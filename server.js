// TikTok Canlı Yayın – Bağış Halayı
// Bağış yapan herkes halaya katılır, en çok elmas gönderen halay başı olur.
// Her bağış ortadaki gelin ve damada takı olarak takılır ve bağışçı için kutlama yapılır.
//
// Çalıştırma:  node server.js tiktok_kullanici_adin
// Ekran:       http://localhost:3000   (OBS / TikTok LIVE Studio'ya "tarayıcı kaynağı" olarak ekle)

import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from 'tiktok-live-connector';

// ---------------- AYARLAR ----------------
const TIKTOK_KULLANICI = (process.argv[2] || process.env.TIKTOK_USER || process.env['TİKTOK_USER'] || 'isinasliiii').trim().replace('@', '');
const PORT = Number(process.env.PORT) || 3000;
const MIN_ELMAS = Number(process.env.MIN_ELMAS) || 1;     // halaya girmek için gereken toplam elmas
const SKOR_DOSYASI = './skorlar.json';                     // yayın kapanıp açılsa da skorlar kalsın
const SIGN_API_KEY = process.env.SIGN_API_KEY || undefined; // (isteğe bağlı) eulerstream.com anahtarı
// -----------------------------------------

// ---------- Skorlar ----------
/** @type {Map<string, {id:string,name:string,avatar:string,diamonds:number,firstAt:number}>} */
let skorlar = new Map();
/** Gelin ve damada takılan takılar (her hediye bir takı) */
let takilar = [];
try {
  const veri = JSON.parse(fs.readFileSync(SKOR_DOSYASI, 'utf8'));
  for (const s of Array.isArray(veri) ? veri : veri.skorlar) skorlar.set(s.id, s);
  takilar = Array.isArray(veri) ? [] : veri.takilar || [];
  console.log(`📂 ${skorlar.size} kişilik eski skor, ${takilar.length} takı yüklendi`);
} catch { /* ilk çalıştırma */ }

function kaydet() {
  fs.writeFile(SKOR_DOSYASI, JSON.stringify({ skorlar: [...skorlar.values()], takilar }), () => {});
}

// Halay sırası: en çok elmas en başta (halay başı). Eşitlikte önce gelen önde.
function halaySirasi() {
  return [...skorlar.values()]
    .filter((s) => s.diamonds >= MIN_ELMAS || s.katilim)
    .sort((a, b) => b.diamonds - a.diamonds || a.firstAt - b.firstAt);
}

function bagisEkle({ id, name, avatar, giftName, count, diamonds }) {
  const eskiBas = halaySirasi()[0]?.id;

  const s = skorlar.get(id) || { id, name, avatar: '', diamonds: 0, firstAt: Date.now() };
  s.name = name || s.name;
  s.avatar = avatar || s.avatar;
  s.diamonds += diamonds;
  skorlar.set(id, s);
    takilar.push({ id, name: s.name, diamonds, giftName });  if (takilar.length > 500) takilar = takilar.slice(-500);
  kaydet();

  const sira = halaySirasi();
  const basDegisti = sira.length > 0 && sira[0].id !== eskiBas;

  console.log(`🎁 ${name}: ${count}x ${giftName} (+${diamonds}💎, toplam ${s.diamonds})` +
    (basDegisti ? `  👑 YENİ HALAY BAŞI!` : ''));

  yayinla({
    type: 'update',
    dancers: sira,
    gift: { id, name, avatar: s.avatar, giftName, count, diamonds, total: s.diamonds },
    leaderChanged: basDegisti,
  });
}

// Hediye atmadan da katılmak: yoruma "halay" yazan ya da takip eden halaya 0 elmasla katılır
function katilimEkle({ id, name, avatar, neden }) {
  if (skorlar.has(id)) return;                       // zaten halayda
  const eskiBas = halaySirasi()[0]?.id;
  skorlar.set(id, { id, name, avatar: avatar || '', diamonds: 0, firstAt: Date.now(), katilim: true });
  kaydet();
  const sira = halaySirasi();
  console.log(`💃 ${name} halaya katıldı (${neden})`);
  yayinla({ type: 'update', dancers: sira, gift: null, katilan: { id, name, neden }, leaderChanged: sira.length > 0 && sira[0].id !== eskiBas });
}

// ---------- Web sunucusu + WebSocket ----------
const app = express();
// index.html "public" klasöründe ya da (telefondan yüklendiyse) server.js'in yanında olabilir
app.use(express.static(fs.existsSync('public/index.html') ? 'public' : '.', { index: 'index.html' }));
// İnternette barındırırken sunucunun uyumaması için ekran bunu arada bir çağırır
app.get('/ping', (_req, res) => res.send('ok'));

// Test: http://localhost:3000/test?name=Ayşe&d=50
app.get('/test', (req, res) => {
  const name = String(req.query.name || 'Test' + Math.floor(Math.random() * 100));
  const d = Math.max(1, Number(req.query.d) || 1);
  bagisEkle({ id: 'test_' + name, name, avatar: '', giftName: 'Test hediyesi', count: 1, diamonds: d });
  res.send(`${name} +${d} elmas eklendi`);
});

// Yorumla katılma testi: http://localhost:3000/katil?name=Ayşe
app.get('/katil', (req, res) => {
  const name = String(req.query.name || 'Misafir' + Math.floor(Math.random() * 100));
  katilimEkle({ id: 'test_' + name, name, avatar: '', neden: 'yorum' });
  res.send(`${name} halaya katıldı`);
});

// Sıfırla: http://localhost:3000/reset
app.get('/reset', (_req, res) => {
  skorlar.clear();
  takilar = [];
  kaydet();
  yayinla({ type: 'update', dancers: [], gift: null, leaderChanged: false, takilar: [] });
  res.send('Halay sıfırlandı');
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function yayinla(mesaj) {
  const veri = JSON.stringify(mesaj);
  for (const c of wss.clients) if (c.readyState === 1) c.send(veri);
}

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'update', dancers: halaySirasi(), gift: null, leaderChanged: false, takilar }));
});

server.listen(PORT, () => {
  console.log(`\n💃 Halay ekranı hazır: http://localhost:${PORT}`);
  console.log(`🧪 Test bağışı:       http://localhost:${PORT}/test?name=Ayşe&d=50`);
  console.log(`♻️  Sıfırla:           http://localhost:${PORT}/reset\n`);
});

// ---------- TikTok bağlantısı ----------
function avatarBul(u = {}) {
  return (
    u.profilePicture?.url?.[0] ||
    u.profilePicture?.urlList?.[0] ||
    u.avatarThumb?.urlList?.[0] ||
    u.avatarThumb?.url?.[0] ||
    ''
  );
}

function tiktokBaglan() {
  if (!TIKTOK_KULLANICI) {
    console.log('⚠️  TikTok kullanıcı adı verilmedi, sadece TEST modunda çalışıyor.');
    console.log('    Gerçek yayın için:  node server.js kullanici_adin\n');
    return;
  }

  const baglanti = new TikTokLiveConnection(TIKTOK_KULLANICI, {
    enableExtendedGiftInfo: false,
    signApiKey: SIGN_API_KEY,
  });

  const dene = () => {
    baglanti
      .connect()
      .then((st) => console.log(`✅ @${TIKTOK_KULLANICI} yayınına bağlandı (oda ${st.roomId})`))
      .catch((err) => {
        console.log(`⏳ Bağlanılamadı (${err?.message || err}). Yayın açık mı? 15 sn sonra tekrar...`);
        setTimeout(dene, 15000);
      });
  };

  baglanti.on(WebcastEvent.GIFT, (data) => {
    const detay = data.giftDetails ?? data.gift ?? {};
    const giftType = detay.giftType ?? detay.type;

    // Seri (combo) hediyelerde seri bitene kadar bekle, sonra toplamı say
    if (giftType === 1 && !data.repeatEnd) return;

    const tekElmas = detay.diamondCount ?? data.extendedGiftInfo?.diamond_count ?? 1;
    const adet = data.repeatCount || 1;
    const u = data.user ?? {};
    const id = u.uniqueId || u.displayId || u.idStr || String(u.userId || u.id || 'bilinmeyen');

    bagisEkle({
      id,
      name: u.nickname || u.uniqueId || u.displayId || 'İsimsiz',
      avatar: avatarBul(u),
      giftName: detay.giftName ?? detay.name ?? data.extendedGiftInfo?.name ?? 'Hediye',
      count: adet,
      diamonds: tekElmas * adet,
    });
  });

  const kisi = (data) => {
    const u = data.user ?? {};
    return {
      id: u.uniqueId || u.displayId || u.idStr || String(u.userId || u.id || 'bilinmeyen'),
      name: u.nickname || u.uniqueId || u.displayId || 'İsimsiz',
      avatar: avatarBul(u),
    };
  };
  // yoruma "halay" yazan katılır
  baglanti.on(WebcastEvent.CHAT, (data) => {
    const yazi = String(data.comment ?? data.content ?? '').toLocaleLowerCase('tr-TR');
    if (yazi.includes('halay')) katilimEkle({ ...kisi(data), neden: 'yorum' });
  });
  // takip eden katılır
  baglanti.on(WebcastEvent.FOLLOW, (data) => katilimEkle({ ...kisi(data), neden: 'takip' }));

  baglanti.on(ControlEvent.DISCONNECTED, () => {
    console.log('🔌 Bağlantı koptu, 10 sn sonra tekrar bağlanılacak...');
    setTimeout(dene, 10000);
  });

  baglanti.on(WebcastEvent.STREAM_END, () => console.log('🏁 Yayın bitti.'));

  dene();
}

tiktokBaglan();
