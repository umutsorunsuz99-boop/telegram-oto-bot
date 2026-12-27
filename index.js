const { MongoClient } = require("mongodb");
const express = require("express");
const http = require("http");
const https = require("https");

const app = express();
app.use(express.json());
const port = process.env.PORT || 10000;

const BOT_SAYISI = 10;
const TG_HOST = "api.telegram.org";

let dbClient = null;
let ayarCol = null;
let logKayitlari = ["10'lu Telegram Bot Paneli hazır."];

function bosBotAyar(varsayilanToken = "") {
  return {
    token: varsayilanToken,
    botAdi: "",
    bagli: false,
    hedefler: "",
    etiket: "",
    hiz: 10,
    mod: "sirali",
    rastgeleSayiMod: "acik",
    mesajlar: "",
    grupIsimleri: "",
    isimHiz: 30,
    mesajAktif: false,
    isimAktif: false
  };
}

let botlar = {};
let calismaVerisi = {};

for (let i = 1; i <= BOT_SAYISI; i++) {
  botlar[i] = bosBotAyar(process.env[`BOT_TOKEN_${i}`] || "");
  calismaVerisi[i] = { mesajDongusu: null, isimDongusu: null, mesajSayaci: 0, isimSayaci: 0, sonUpdateId: 0 };
}

function logEkle(m) {
  const s = new Date().toLocaleTimeString("tr-TR", { timeZone: "Europe/Istanbul" });
  logKayitlari.unshift(`[${s}] ${m}`);
  if (logKayitlari.length > 25) logKayitlari.pop();
}

function tgApi(token, method, body = null) {
  return new Promise((resolve, reject) => {
    const postData = body ? JSON.stringify(body) : null;
    const options = {
      hostname: TG_HOST,
      port: 443,
      path: `/bot${token}/${method}`,
      method: body ? "POST" : "GET",
      headers: body ? {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(postData)
      } : {}
    };

    const req = https.request(options, (res) => {
      let raw = "";
      res.on("data", (chunk) => { raw += chunk; });
      res.on("end", () => {
        try {
          const data = JSON.parse(raw);
          if (!data.ok) return reject(new Error(data.description || "Telegram Hatası"));
          resolve(data.result);
        } catch (e) {
          reject(new Error("Geçersiz yanıt alındı"));
        }
      });
    });

    req.on("error", (err) => reject(err));
    if (postData) req.write(postData);
    req.end();
  });
}

async function mongoHazirla() {
  if (dbClient || !process.env.MONGO_URI) return;
  try {
    dbClient = new MongoClient(process.env.MONGO_URI);
    await dbClient.connect();
    const db = dbClient.db("sorunsuz_multi_botfather");
    ayarCol = db.collection("ayarlar");

    const kayit = await ayarCol.findOne({ _id: "botlar_10_v1" });
    if (kayit && kayit.veri) {
      for (let i = 1; i <= BOT_SAYISI; i++) {
        if (kayit.veri[i]) {
          botlar[i] = { ...botlar[i], ...kayit.veri[i], bagli: false };
        }
      }
    }
    logEkle("MongoDB kalıcı hafıza bağlandı.");
  } catch (e) {
    logEkle("MongoDB hatası: " + e.message);
  }
}

async function ayarlariKaydet() {
  if (!ayarCol) return;
  try {
    await ayarCol.updateOne({ _id: "botlar_10_v1" }, { $set: { veri: botlar } }, { upsert: true });
  } catch (e) {}
}

async function botDogrula(id) {
  const b = botlar[id];
  if (!b || !b.token || !b.token.includes(":")) {
    if (b) { b.bagli = false; b.botAdi = ""; }
    return { ok: false, hata: "Token formatı hatalı (İçinde : olmalı)" };
  }
  try {
    const me = await tgApi(b.token, "getMe");
    b.bagli = true;
    b.botAdi = `@${me.username}`;
    logEkle(`Bot ${id} (${b.botAdi}) bağlandı.`);
    return { ok: true };
  } catch (e) {
    b.bagli = false;
    b.botAdi = "";
    logEkle(`Bot ${id} hata: ${e.message}`);
    return { ok: false, hata: e.message };
  }
}

function mesajDongusunuCalistir(id) {
  const b = botlar[id];
  const cv = calismaVerisi[id];
  const hedefler = b.hedefler.split(",").map(x => x.trim()).filter(Boolean);
  const havuz = b.mesajlar.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (!b.bagli || !hedefler.length || !havuz.length) return false;

  if (cv.mesajDongusu) clearInterval(cv.mesajDongusu);
  b.mesajAktif = true;
  const hiz = Math.max(3, parseInt(b.hiz) || 10);

  const gonder = async () => {
    if (!b.bagli || !b.mesajAktif) return;
    try {
      const idx = b.mod === "rastgele"
        ? Math.floor(Math.random() * havuz.length)
        : cv.mesajSayaci % havuz.length;

      const hamMesaj = b.etiket ? `${b.etiket} ${havuz[idx]}` : havuz[idx];
      let sonMesaj = hamMesaj;
      let logEk = "";

      if (b.rastgeleSayiMod === "acik") {
        const rastgeleSayi = Math.floor(Math.random() * 1000) + 1;
        sonMesaj = `${hamMesaj} #${rastgeleSayi}`;
        logEk = ` (#${rastgeleSayi})`;
      }

      for (const chat_id of hedefler) {
        await tgApi(b.token, "sendMessage", { chat_id, text: sonMesaj });
      }
      cv.mesajSayaci++;
      logEkle(`[Bot ${id}] Tur #${cv.mesajSayaci} gönderildi${logEk}.`);
    } catch (e) {
      logEkle(`[Bot ${id}] Gönderim hatası: ${e.message}`);
    }
  };

  gonder();
  cv.mesajDongusu = setInterval(gonder, hiz * 1000);
  return true;
}

function isimDongusunuCalistir(id) {
  const b = botlar[id];
  const cv = calismaVerisi[id];
  const hedefler = b.hedefler.split(",").map(x => x.trim()).filter(Boolean);
  const isimler = b.grupIsimleri.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  if (!b.bagli || !hedefler.length || !isimler.length) return false;

  if (cv.isimDongusu) clearInterval(cv.isimDongusu);
  b.isimAktif = true;
  const hiz = Math.max(15, parseInt(b.isimHiz) || 30);

  const degistir = async () => {
    if (!b.bagli || !b.isimAktif) return;
    try {
      const title = isimler[cv.isimSayaci % isimler.length];
      for (const chat_id of hedefler) {
        await tgApi(b.token, "setChatTitle", { chat_id, title });
      }
      cv.isimSayaci++;
      logEkle(`[Bot ${id}] Grup adı "${title}" yapıldı.`);
    } catch (e) {
      logEkle(`[Bot ${id}] İsim hatası: ${e.message}`);
    }
  };

  degistir();
  cv.isimDongusu = setInterval(degistir, hiz * 1000);
  return true;
}

setInterval(async () => {
  for (let id = 1; id <= BOT_SAYISI; id++) {
    const b = botlar[id];
    const cv = calismaVerisi[id];
    if (!b.bagli || !b.token) continue;
    try {
      const updates = await tgApi(b.token, `getUpdates?offset=${cv.sonUpdateId + 1}&timeout=0`);
      for (const u of updates) {
        cv.sonUpdateId = u.update_id;
        const msg = u.message || u.channel_post;
        if (msg && msg.text && msg.text.trim().startsWith("/id")) {
          const cid = msg.chat.id;
          const cname = msg.chat.title || msg.chat.first_name || "Sohbet";
          await tgApi(b.token, "sendMessage", {
            chat_id: cid,
            text: `📌 Sohbet: ${cname}\n🆔 ID: ${cid}`
          });
          logEkle(`[Bot ${id}] /id istendi -> ${cname}: ${cid}`);
        }
      }
    } catch (e) {}
  }
}, 4000);

async function sistemiBaslat() {
  await mongoHazirla();
  for (let id = 1; id <= BOT_SAYISI; id++) {
    const sonuc = await botDogrula(id);
    if (sonuc.ok) {
      if (botlar[id].mesajAktif) mesajDongusunuCalistir(id);
      if (botlar[id].isimAktif) isimDongusunuCalistir(id);
    }
  }
}

app.get("/ping", (req, res) => res.send("OK"));

app.get("/api/durum", (req, res) => {
  const ozet = {};
  for (let id = 1; id <= BOT_SAYISI; id++) {
    ozet[id] = {
      ...botlar[id],
      mesajSayaci: calismaVerisi[id].mesajSayaci,
      isimSayaci: calismaVerisi[id].isimSayaci
    };
  }
  res.json({ botlar: ozet, logKayitlari });
});

app.post("/api/kaydet/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (!botlar[id]) return res.status(400).json({ hata: "Geçersiz bot" });
  Object.assign(botlar[id], req.body);
  const sonuc = await botDogrula(id);
  await ayarlariKaydet();
  res.json({ ok: true, bagli: botlar[id].bagli, botAdi: botlar[id].botAdi, hata: sonuc.hata || "" });
});

app.post("/api/mesaj-baslat/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (!botlar[id]) return res.status(400).json({ hata: "Geçersiz bot" });
  Object.assign(botlar[id], req.body);
  if (!botlar[id].bagli) await botDogrula(id);
  if (!botlar[id].bagli) return res.status(400).json({ hata: "Önce geçerli Bot Token kaydedin!" });
  if (!mesajDongusunuCalistir(id)) return res.status(400).json({ hata: "Hedef ID ve mesaj girin!" });
  await ayarlariKaydet();
  res.json({ ok: true });
});

app.post("/api/mesaj-durdur/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (!botlar[id]) return res.status(400).json({ hata: "Geçersiz bot" });
  if (calismaVerisi[id].mesajDongusu) clearInterval(calismaVerisi[id].mesajDongusu);
  botlar[id].mesajAktif = false;
  await ayarlariKaydet();
  logEkle(`[Bot ${id}] Mesaj gönderimi durduruldu.`);
  res.json({ ok: true });
});

app.post("/api/isim-baslat/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (!botlar[id]) return res.status(400).json({ hata: "Geçersiz bot" });
  Object.assign(botlar[id], req.body);
  if (!botlar[id].bagli) await botDogrula(id);
  if (!botlar[id].bagli) return res.status(400).json({ hata: "Önce geçerli Bot Token kaydedin!" });
  if (!isimDongusunuCalistir(id)) return res.status(400).json({ hata: "Hedef ID ve grup isimleri girin!" });
  await ayarlariKaydet();
  res.json({ ok: true });
});

app.post("/api/isim-durdur/:id", async (req, res) => {
  const id = parseInt(req.params.id);
  if (!botlar[id]) return res.status(400).json({ hata: "Geçersiz bot" });
  if (calismaVerisi[id].isimDongusu) clearInterval(calismaVerisi[id].isimDongusu);
  botlar[id].isimAktif = false;
  await ayarlariKaydet();
  logEkle(`[Bot ${id}] İsim değişimi durduruldu.`);
  res.json({ ok: true });
});

const htmlSayfa = `<!DOCTYPE html>
<html lang="tr" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>SORUNSUZ 10x BOT</title>
  <style>
    * { box-sizing: border-box; font-family: sans-serif; }
    body { margin: 0; padding: 14px; background: #000000; color: #e5e7eb; }
    .container { max-width: 540px; margin: 0 auto; background: #0a0a0c; border: 1px solid #1f1f24; border-radius: 18px; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1f1f24; padding-bottom: 12px; margin-bottom: 12px; }
    .brand { font-size: 19px; font-weight: 900; color: #38bdf8; }
    .tabs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 14px; }
    .tab { padding: 8px 4px; border-radius: 9px; background: #121216; border: 1px solid #222228; color: #9ca3af; font-weight: bold; text-align: center; cursor: pointer; font-size: 12px; }
    .tab.active { background: #38bdf8; color: #000000; border-color: #38bdf8; }
    .badge { padding: 4px 10px; border-radius: 20px; font-size: 11px; font-weight: bold; }
    .on { background: rgba(56,189,248,0.12); color: #38bdf8; border: 1px solid #38bdf8; }
    .off { background: rgba(244,63,94,0.12); color: #fb7185; border: 1px solid #f43f5e; }
    .card { background: #111115; border: 1px solid #1f1f24; border-radius: 12px; padding: 12px; margin-bottom: 12px; }
    .title { font-size: 12px; font-weight: bold; color: #38bdf8; margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; }
    .row { display: flex; gap: 8px; margin-bottom: 8px; }
    .col { flex: 1; }
    label { display: block; font-size: 11px; color: #9ca3af; margin-bottom: 4px; }
    input, textarea, select { width: 100%; background: #050507; border: 1px solid #27272a; border-radius: 8px; padding: 10px; color: #f4f4f5; font-size: 13px; }
    button { border: none; border-radius: 8px; padding: 10px 12px; font-size: 13px; font-weight: bold; cursor: pointer; }
    .btn-blue { background: #38bdf8; color: #000000; flex: 1; }
    .btn-violet { background: #8b5cf6; color: #ffffff; flex: 1; }
    .btn-stop { background: #1f1f24; color: #d4d4d8; }
    .hint { font-size: 11px; color: #9ca3af; margin-top: 4px; }
    .console { background: #030304; border: 1px solid #1f1f24; border-radius: 8px; padding: 8px; font-family: monospace; font-size: 11px; color: #38bdf8; max-height: 140px; overflow-y: auto; }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="brand">SORUNSUZ 10x BOT</div>
      <span id="bBag" class="badge off">BAĞLI DEĞİL</span>
    </div>

    <div class="tabs" id="tabsContainer"></div>

    <div class="card">
      <div class="title"><span id="seciliBotBaslik">🔑 Bot 1 • @BotFather Token</span><span id="botUserLabel" style="color:#9ca3af;"></span></div>
      <div class="row">
        <input type="text" id="tokenInput" placeholder="7123456789:AAHdqTcvCH1v...">
        <button id="btnBagla" class="btn-blue" style="flex:0 0 auto;" onclick="tokenBagla()">Bağla</button>
      </div>
      <div class="hint">💡 İpucu: Botu gruba ekledikten sonra gruba <b>/id</b> yazarsanız bot sohbet ID'sini anında verir.</div>
    </div>

    <div class="card">
      <div class="title"><span>🎯 Hedef Grup / Kanal ID'leri</span></div>
      <input type="text" id="hedefInput" oninput="anlikKaydet()" placeholder="-1001234567890, @kanaladi">
    </div>

    <div class="card">
      <div class="title"><span>💬 Otomatik Mesaj</span><span id="bMes" class="badge off">DURDURULDU</span></div>
      <div class="row">
        <div class="col"><label>Ön Ek / Etiket</label><input type="text" id="etiketInput" oninput="anlikKaydet()"></div>
        <div class="col"><label>Hız (Sn)</label><input type="number" id="hizInput" oninput="anlikKaydet()" value="10" min="3"></div>
      </div>
      <div class="row">
        <div class="col"><label>Gönderim Modu</label><select id="modInput" onchange="anlikKaydet()"><option value="sirali">Sıralı</option><option value="rastgele">Rastgele</option></select></div>
        <div class="col"><label>Rastgele Sayı (#1-1000)</label><select id="sayiModInput" onchange="anlikKaydet()"><option value="acik">Açık (#1-1000)</option><option value="kapali">Kapalı</option></select></div>
      </div>
      <label>Mesaj Havuzu (Her satıra bir mesaj)</label>
      <textarea id="mesajInput" oninput="anlikKaydet()" rows="3"></textarea>
      <div class="row" style="margin-top:8px;">
        <button class="btn-blue" onclick="mesajBaslat()">▶ Başlat</button>
        <button class="btn-stop" onclick="mesajDurdur()">Durdur</button>
      </div>
    </div>

    <div class="card">
      <div class="title"><span>✏️ Otomatik Grup Adı</span><span id="bIsm" class="badge off">DURDURULDU</span></div>
      <div class="row">
        <div class="col" style="flex:2;"><label>Grup İsimleri</label><textarea id="isimInput" oninput="anlikKaydet()" rows="2"></textarea></div>
        <div class="col"><label>Süre (Sn)</label><input type="number" id="isimHizInput" oninput="anlikKaydet()" value="30" min="15"></div>
      </div>
      <div class="row">
        <button class="btn-violet" onclick="isimBaslat()">▶ Başlat</button>
        <button class="btn-stop" onclick="isimDurdur()">Durdur</button>
      </div>
    </div>

    <div class="console" id="consoleBox">Sistem hazır...</div>
    <div style="display:flex; justify-content:space-between; font-size:12px; color:#9ca3af; margin-top:6px;">
      <span>Seçili Bot Mesaj Turu: <b id="sMes">0</b></span>
      <span>İsim Değişimi: <b id="sIsm">0</b></span>
    </div>
  </div>

  <script>
    var BOT_SAYISI = 10;
    var aktifSekme = 1;
    var sonData = null;
    var formYuklendi = false;
    var timer = null;

    var tabsContainer = document.getElementById("tabsContainer");
    for (var i = 1; i <= BOT_SAYISI; i++) {
      (function(no) {
        var div = document.createElement("div");
        div.id = "tab" + no;
        div.className = "tab" + (no === 1 ? " active" : "");
        div.textContent = "Bot " + no;
        div.onclick = function() { sekmeSec(no); };
        tabsContainer.appendChild(div);
      })(i);
    }

    function sekmeSec(no) {
      aktifSekme = no;
      formYuklendi = false;
      document.getElementById("seciliBotBaslik").textContent = "🔑 Bot " + no + " • @BotFather Token";
      for (var i = 1; i <= BOT_SAYISI; i++) {
        document.getElementById("tab" + i).className = "tab" + (i === no ? " active" : "");
      }
      if (sonData) arayuzuDoldur(sonData);
    }

    function formVerisiAl() {
      return {
        token: document.getElementById("tokenInput").value.trim(),
        hedefler: document.getElementById("hedefInput").value,
        etiket: document.getElementById("etiketInput").value,
        hiz: document.getElementById("hizInput").value,
        mod: document.getElementById("modInput").value,
        rastgeleSayiMod: document.getElementById("sayiModInput").value,
        mesajlar: document.getElementById("mesajInput").value,
        grupIsimleri: document.getElementById("isimInput").value,
        isimHiz: document.getElementById("isimHizInput").value
      };
    }

    function anlikKaydet() {
      clearTimeout(timer);
      var secili = aktifSekme;
      timer = setTimeout(function() {
        fetch("/api/kaydet/" + secili, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(formVerisiAl())
        }).catch(function() {});
      }, 800);
    }

    function tokenBagla() {
      var btn = document.getElementById("btnBagla");
      btn.textContent = "Bağlanıyor...";
      fetch("/api/kaydet/" + aktifSekme, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formVerisiAl())
      })
      .then(function(res) { return res.json(); })
      .then(function(d) {
        btn.textContent = "Bağla";
        if (!d.bagli) alert("Hata: " + (d.hata || "Token geçersiz!"));
        formYuklendi = false;
        guncelle();
      })
      .catch(function(err) {
        btn.textContent = "Bağla";
        alert("Sunucu bağlantı hatası: " + err.message);
      });
    }

    function arayuzuDoldur(d) {
      for (var i = 1; i <= BOT_SAYISI; i++) {
        var tabEl = document.getElementById("tab" + i);
        var bi = d.botlar[i];
        if (tabEl && bi) {
          var durumIkon = (bi.mesajAktif || bi.isimAktif) ? "🟢 " : (bi.bagli ? "🔵 " : "");
          tabEl.textContent = durumIkon + "Bot " + i;
        }
      }

      var b = d.botlar[aktifSekme];
      if (!b) return;

      if (!formYuklendi) {
        formYuklendi = true;
        document.getElementById("tokenInput").value = b.token || "";
        document.getElementById("hedefInput").value = b.hedefler || "";
        document.getElementById("etiketInput").value = b.etiket || "";
        document.getElementById("hizInput").value = b.hiz || 10;
        document.getElementById("modInput").value = b.mod || "sirali";
        document.getElementById("sayiModInput").value = b.rastgeleSayiMod || "acik";
        document.getElementById("mesajInput").value = b.mesajlar || "";
        document.getElementById("isimInput").value = b.grupIsimleri || "";
        document.getElementById("isimHizInput").value = b.isimHiz || 30;
      }

      var bBag = document.getElementById("bBag");
      bBag.textContent = b.bagli ? "BAĞLI" : "BAĞLI DEĞİL";
      bBag.className = "badge " + (b.bagli ? "on" : "off");
      document.getElementById("botUserLabel").textContent = b.botAdi || "";

      var bMes = document.getElementById("bMes");
      bMes.textContent = b.mesajAktif ? "ÇALIŞIYOR" : "DURDURULDU";
      bMes.className = "badge " + (b.mesajAktif ? "on" : "off");

      var bIsm = document.getElementById("bIsm");
      bIsm.textContent = b.isimAktif ? "ÇALIŞIYOR" : "DURDURULDU";
      bIsm.className = "badge " + (b.isimAktif ? "on" : "off");

      document.getElementById("sMes").textContent = b.mesajSayaci || 0;
      document.getElementById("sIsm").textContent = b.isimSayaci || 0;
      if (d.logKayitlari) document.getElementById("consoleBox").innerHTML = d.logKayitlari.join("<br>");
    }

    function guncelle() {
      fetch("/api/durum")
        .then(function(res) { return res.json(); })
        .then(function(data) {
          sonData = data;
          arayuzuDoldur(sonData);
        })
        .catch(function() {});
    }

    function mesajBaslat() {
      fetch("/api/mesaj-baslat/" + aktifSekme, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formVerisiAl())
      })
      .then(function(res) { return res.json(); })
      .then(function(d) {
        if (d.hata) alert(d.hata); else guncelle();
      });
    }

    function mesajDurdur() {
      fetch("/api/mesaj-durdur/" + aktifSekme, { method: "POST" }).then(guncelle);
    }

    function isimBaslat() {
      fetch("/api/isim-baslat/" + aktifSekme, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formVerisiAl())
      })
      .then(function(res) { return res.json(); })
      .then(function(d) {
        if (d.hata) alert(d.hata); else guncelle();
      });
    }

    function isimDurdur() {
      fetch("/api/isim-durdur/" + aktifSekme, { method: "POST" }).then(guncelle);
    }

    setInterval(guncelle, 2000);
    guncelle();
  </script>
</body>
</html>`;

app.get("/", (req, res) => {
  res.send(htmlSayfa);
});

app.listen(port, () => {
  console.log("SORUNSUZ 10x BOT aktif: " + port);
  const u = process.env.RENDER_EXTERNAL_URL;
  if (u) setInterval(() => { (u.startsWith("https") ? https : http).get(`${u}/ping`, ()=>{}).on("error", ()=>{}); }, 240000);
});

sistemiBaslat();
// KOD BITTI
