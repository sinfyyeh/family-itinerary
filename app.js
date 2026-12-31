'use strict';

const API_URL = String(window.SYDNEY_API_URL || '').trim();
let DATA = null;
let profile = localStorage.getItem('sydney-profile') || null;
let dayIndex = 0;
let records = {};   // { profileId: { stopId: {checked, note} } }
let photos = [];    // 當天此人的照片 metadata
let viewerPhoto = null;

const $ = id => document.getElementById(id);
const profileName = id => (DATA.profiles.find(p => p.id === id) || {}).name || id;
const myRecord = stopId => (records[profile] && records[profile][stopId]) || {};

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove('show'), 3200);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function api(action, payload = {}) {
  if (!API_URL || API_URL.includes('PASTE_APPS_SCRIPT')) {
    const err = new Error('尚未設定 Apps Script 網址，請先完成部署並修改 config.js');
    err.code = 'API_NOT_CONFIGURED';
    throw err;
  }
  const passcode = localStorage.getItem('sydney-passcode') || '';
  let res;
  try {
    // text/plain 是 simple request，可避免 Apps Script Web App 的 CORS preflight 問題。
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, passcode, ...payload }),
      redirect: 'follow',
    });
  } catch (_) {
    throw new Error('連不到後端，請檢查網路後再試一次');
  }
  const json = await res.json().catch(() => null);
  if (!json) throw new Error(`後端回應不正確 (${res.status})`);
  if (!json.ok) {
    const err = new Error(json.error || '請求失敗');
    err.code = json.code || 'SERVER_ERROR';
    throw err;
  }
  return json;
}

async function init() {
  bindStaticEvents();
  if (!API_URL || API_URL.includes('PASTE_APPS_SCRIPT')) {
    $('gateStatus').textContent = '尚未完成部署：請先把 Apps Script Web App 網址填入 config.js。';
    return;
  }
  const saved = localStorage.getItem('sydney-passcode');
  if (saved) {
    $('gateStatus').textContent = '載入中…';
    try {
      await bootstrap();
      return;
    } catch (e) {
      if (e.code === 'PASSCODE_REQUIRED') localStorage.removeItem('sydney-passcode');
      $('gateStatus').textContent = e.message;
    }
  }
  $('passcodeInput').focus();
}

function bindStaticEvents() {
  $('passcodeForm').onsubmit = async ev => {
    ev.preventDefault();
    const entered = $('passcodeInput').value.trim();
    if (!entered) return;
    localStorage.setItem('sydney-passcode', entered);
    $('passcodeSubmit').disabled = true;
    $('gateStatus').textContent = '確認中…';
    try {
      await bootstrap();
    } catch (e) {
      localStorage.removeItem('sydney-passcode');
      $('gateStatus').textContent = e.message;
    } finally {
      $('passcodeSubmit').disabled = false;
    }
  };

  $('switchUser').onclick = () => {
    profile = null;
    localStorage.removeItem('sydney-profile');
    $('trip').hidden = true;
    $('topbar').hidden = true;
    $('picker').hidden = false;
  };
  $('copyRecap').onclick = copyRecap;
  $('copyRecapText').onclick = copyRecapText;
  $('viewerClose').onclick = closeViewer;
  $('viewerDelete').onclick = deleteViewerPhoto;
  $('viewer').addEventListener('click', ev => {
    if (ev.target === $('viewer')) closeViewer();
  });
}

async function bootstrap() {
  const result = await api('bootstrap');
  DATA = result.itinerary;
  records = result.records || {};
  $('gate').hidden = true;
  $('tripTitle').textContent = DATA.title || '家人行程表';
  $('tripSubtitle').textContent = DATA.subtitle || '先選你的名字';
  renderPicker();
  if (profile && DATA.profiles.some(p => p.id === profile)) {
    await enterTrip();
  } else {
    $('picker').hidden = false;
  }
}

function renderPicker() {
  const list = $('profileList');
  list.innerHTML = '';
  for (const p of DATA.profiles) {
    const b = document.createElement('button');
    b.className = 'profile';
    b.type = 'button';
    const av = (window.AVATARS || {})[p.id];
    b.innerHTML = (av ? `<img class="avatar" src="${av}" alt="">` : `<span class="avatar">${escapeHtml(p.name[0] || '?')}</span>`) + `<span>${escapeHtml(p.name)}</span>`;
    b.onclick = async () => {
      profile = p.id;
      localStorage.setItem('sydney-profile', profile);
      await enterTrip();
    };
    list.appendChild(b);
  }
}

async function enterTrip() {
  $('picker').hidden = true;
  $('trip').hidden = false;
  $('topbar').hidden = false;
  $('who').textContent = profileName(profile);
  const whoAv = (window.AVATARS || {})[profile];
  $('whoAvatar').hidden = !whoAv;
  if (whoAv) $('whoAvatar').src = whoAv;
  $('copyRecapText').hidden = profile !== 'sinfy';
  const today = new Date().toLocaleDateString('en-CA');
  const idx = DATA.days.findIndex(d => d.date === today);
  if (idx >= 0) dayIndex = idx;
  else if (today < DATA.days[0].date) dayIndex = -2;
  else dayIndex = DATA.days.length - 1;
  renderDayNav();
  if (dayIndex === -2) showPrep(); else await renderDay();
}

function renderDayNav() {
  const nav = $('dayNav');
  nav.innerHTML = '';
  const pb = document.createElement('button');
  pb.type = 'button';
  pb.className = 'dayBtn' + (dayIndex === -2 ? ' active' : '');
  pb.textContent = '出發前準備';
  pb.onclick = () => {
    dayIndex = -2;
    renderDayNav();
    showPrep();
    window.scrollTo({ top: 0 });
  };
  nav.appendChild(pb);
  DATA.days.forEach((d, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dayBtn' + (i === dayIndex ? ' active' : '');
    b.textContent = `${d.date.slice(5).replace('-', '/')}（${d.weekday}）`;
    b.onclick = async () => {
      dayIndex = i;
      renderDayNav();
      await renderDay();
      window.scrollTo({ top: 0 });
    };
    nav.appendChild(b);
  });
  const ab = document.createElement('button');
  ab.type = 'button';
  ab.className = 'dayBtn' + (dayIndex === -1 ? ' active' : '');
  ab.textContent = '附錄・船班';
  ab.onclick = () => {
    dayIndex = -1;
    renderDayNav();
    showAppendix();
    window.scrollTo({ top: 0 });
  };
  nav.appendChild(ab);
  const active = nav.children[dayIndex === -2 ? 0 : dayIndex === -1 ? DATA.days.length + 1 : dayIndex + 1];
  if (active) active.scrollIntoView({ inline: 'center', block: 'nearest' });
}

function updateProgress() {
  const total = DATA.days.reduce((n, d) => n + d.stops.length, 0);
  const done = Object.entries(records[profile] || {}).filter(([id, r]) => r.checked && !id.startsWith('prep-') && !id.startsWith('free-')).length;
  $('progress').textContent = `${done}/${total} 已完成`;
}

const PREP_ITEMS = [
  { id: 'prep-passport', title: '護照' },
  { id: 'prep-eta', title: 'ETA 核准截圖存手機' },
  { id: 'prep-idp', title: '國際駕照＋台灣駕照正本（開車的人）' },
  { id: 'prep-credit-card', title: '感應式信用卡（確認海外交易有開通）' },
  { id: 'prep-cash', title: '澳幣現金（全家共用）' },
  { id: 'prep-network', title: '手機網路（eSIM 或漫遊開通）' },
  { id: 'prep-adapter', title: '澳洲轉接頭（Type I 八字型）＋充電線' },
  { id: 'prep-powerbank', title: '行動電源（放隨身行李，不要托運）' },
  { id: 'prep-medicine', title: '個人藥品' },
];

function showPrep() {
  $('prep').hidden = false;
  $('appendix').hidden = true;
  $('dayHero').hidden = true;
  $('dayMeta').hidden = true;
  $('stops').hidden = true;
  $('recap').hidden = true;
  $('prepHero').style.backgroundImage =
    `linear-gradient(180deg, rgba(10,20,35,.15), rgba(10,20,35,.55)), url("${(window.HERO_IMAGES || {})['0210'] || ''}")`;
  const box = $('prepList');
  box.innerHTML = '';
  for (const item of PREP_ITEMS) {
    const rec = myRecord(item.id);
    const card = document.createElement('article');
    card.className = 'stop' + (rec.checked ? ' done' : '');
    card.innerHTML = `
      <div class="stopHead">
        <input type="checkbox" ${rec.checked ? 'checked' : ''} aria-label="完成 ${escapeHtml(item.title)}">
        <div><div class="stopTitle">${escapeHtml(item.title)}</div></div>
      </div>`;
    const checkbox = card.querySelector('input[type=checkbox]');
    checkbox.onchange = async () => {
      card.classList.toggle('done', checkbox.checked);
      await saveRecord(item.id, { checked: checkbox.checked });
    };
    box.appendChild(card);
  }
  updateProgress();
}

function showAppendix() {
  $('prep').hidden = true;
  $('appendix').hidden = false;
  $('dayHero').hidden = true;
  $('dayMeta').hidden = true;
  $('stops').hidden = true;
  $('recap').hidden = true;
}

async function renderDay() {
  $('prep').hidden = true;
  $('appendix').hidden = true;
  $('dayHero').hidden = false;
  $('dayMeta').hidden = false;
  $('stops').hidden = false;
  $('recap').hidden = false;
  const day = DATA.days[dayIndex];
  const hero = $('dayHero');
  hero.className = day.hero || '';
  const mmdd = day.date.slice(5).replace('-', '');
  hero.style.backgroundImage =
    `linear-gradient(180deg, rgba(10,20,35,.15), rgba(10,20,35,.55)), url("${(window.HERO_IMAGES || {})[mmdd] || '' }")`;
  hero.innerHTML =
    `<div class="date">${escapeHtml(day.date)}（${escapeHtml(day.weekday)}）${day.tag ? '・' + escapeHtml(day.tag) : ''}</div>` +
    `<h2>${escapeHtml(day.title)}</h2>`;
  $('dayMeta').innerHTML =
    `<span class="chip">住：${escapeHtml(day.stay)}</span>` +
    (day.driveKm ? `<span class="chip">開車約 ${escapeHtml(day.driveKm)} 公里</span>` : '') +
    `<span class="chip">${day.stops.length} 個行程點</span>` +
    `<span class="chip" id="weatherChip">天氣載入中…</span>`;
  loadWeather(day);
  loadRecapDownloads(day);

  photos = [];
  try {
    photos = (await api('listPhotos', { profile, date: day.date })).photos || [];
  } catch (e) {
    toast('讀取照片清單失敗：' + e.message);
  }

  const box = $('stops');
  box.innerHTML = '';
  for (const stop of day.stops) box.appendChild(stopCard(day, stop));
  box.appendChild(freeCard(day));
  updateProgress();
}

function freeCard(day) {
  const stop = { id: `free-${day.date}`, title: '自由發揮' };
  const rec = myRecord(stop.id);
  const card = document.createElement('article');
  card.className = 'stop free';
  card.innerHTML = `
    <div class="stopHead"><div><div class="stopTitle">自由發揮</div></div></div>
    <p class="stopDesc">行程有調整、臨時想去的地方，或想記的、想放的照片影片，都寫在這裡。</p>
    <div class="noteBox"><textarea placeholder="自由寫…" aria-label="自由發揮"></textarea></div>
    <div class="photoRow">
      <label class="uploadBtn">＋ 上傳照片/影片
        <input type="file" accept="image/*,video/*" multiple hidden>
      </label>
      <span class="photoCount"></span>
    </div>
    <div class="photoList"></div>`;
  const textarea = card.querySelector('textarea');
  textarea.value = rec.note || '';
  let noteTimer = null;
  textarea.oninput = () => {
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => saveRecord(stop.id, { note: textarea.value }), 700);
  };
  const countEl = card.querySelector('.photoCount');
  const listEl = card.querySelector('.photoList');
  const renderPhotos = () => {
    const mine = photosFor(day, stop);
    countEl.textContent = mine.length ? `已上傳 ${mine.length} 個` : '';
    listEl.innerHTML = '';
    mine.forEach((photo, index) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'photoChip';
      b.textContent = `${isVideo(photo) ? '影片' : '照片'} ${index + 1}`;
      b.title = photo.name;
      b.onclick = () => openViewer(photo);
      listEl.appendChild(b);
    });
  };
  renderPhotos();
  card.querySelector('input[type=file]').onchange = async ev => {
    const files = [...ev.target.files];
    ev.target.value = '';
    if (!files.length) return;
    let saved = 0;
    const failures = [];
    for (let i = 0; i < files.length; i++) {
      toast(`上傳中… ${i + 1}/${files.length}`);
      try {
        const prepared = await prepareFile(files[i]);
        const result = await api('uploadPhoto', { profile, stopId: stop.id, file: prepared });
        photos.push(result.photo);
        photos.sort((a, b) => a.name.localeCompare(b.name));
        saved += 1;
        renderPhotos();
      } catch (e) {
        failures.push(`${files[i].name}：${e.message}`);
      }
    }
    if (saved && !failures.length) toast(`已上傳 ${saved} 個檔案`);
    else if (saved) toast(`已上傳 ${saved} 個，${failures.length} 個失敗`);
    else toast('上傳失敗：' + failures[0]);
  };
  return card;
}

function activityKey(title) {
  return String(title || '').replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 40) || '活動';
}

function photosFor(day, stop) {
  const prefix = `${day.date}_${profileName(profile)}_${activityKey(stop.title)}_`;
  return photos.filter(p => p.name.startsWith(prefix));
}

function stopCard(day, stop) {
  const rec = myRecord(stop.id);
  const card = document.createElement('article');
  card.className = 'stop' + (rec.checked ? ' done' : '');
  card.innerHTML = `
    <div class="stopHead">
      <input type="checkbox" ${rec.checked ? 'checked' : ''} aria-label="完成 ${escapeHtml(stop.title)}">
      <div>
        ${stop.time ? `<div class="stopTime">${escapeHtml(stop.time)}</div>` : ''}
        <div class="stopTitle">${escapeHtml(stop.title)}</div>
      </div>
    </div>
    <p class="stopDesc">${escapeHtml(stop.desc)}</p>
    <div class="noteBox"><textarea placeholder="加備注…" aria-label="${escapeHtml(stop.title)} 備注"></textarea></div>
    <div class="photoRow">
      <label class="uploadBtn">＋ 上傳照片/影片
        <input type="file" accept="image/*,video/*" multiple hidden>
      </label>
      <span class="photoCount"></span>
    </div>
    <div class="photoList"></div>`;

  const checkbox = card.querySelector('input[type=checkbox]');
  checkbox.onchange = async () => {
    card.classList.toggle('done', checkbox.checked);
    await saveRecord(stop.id, { checked: checkbox.checked });
    updateProgress();
  };

  const textarea = card.querySelector('textarea');
  textarea.value = rec.note || '';
  let noteTimer = null;
  textarea.oninput = () => {
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => saveRecord(stop.id, { note: textarea.value }), 700);
  };

  const countEl = card.querySelector('.photoCount');
  const listEl = card.querySelector('.photoList');
  const renderPhotos = () => {
    const mine = photosFor(day, stop);
    countEl.textContent = mine.length ? `已上傳 ${mine.length} 個` : '';
    listEl.innerHTML = '';
    mine.forEach((photo, index) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'photoChip';
      b.textContent = `${isVideo(photo) ? '影片' : '照片'} ${index + 1}`;
      b.title = photo.name;
      b.onclick = () => openViewer(photo);
      listEl.appendChild(b);
    });
  };
  renderPhotos();

  card.querySelector('input[type=file]').onchange = async ev => {
    const files = [...ev.target.files];
    ev.target.value = '';
    if (!files.length) return;

    let saved = 0;
    const failures = [];
    for (let i = 0; i < files.length; i++) {
      toast(`上傳中… ${i + 1}/${files.length}`);
      try {
        const prepared = await prepareFile(files[i]);
        const result = await api('uploadPhoto', { profile, stopId: stop.id, file: prepared });
        photos.push(result.photo);
        photos.sort((a, b) => a.name.localeCompare(b.name));
        saved += 1;
        renderPhotos();
      } catch (e) {
        failures.push(`${files[i].name}：${e.message}`);
      }
    }
    if (saved && !failures.length) toast(`已上傳 ${saved} 個檔案`);
    else if (saved) toast(`已上傳 ${saved} 個，${failures.length} 個失敗`);
    else toast('上傳失敗：' + failures[0]);
    if (failures.length) console.warn('上傳失敗', failures);
  };

  return card;
}

function isVideo(file) {
  return (file.mimeType || file.type || '').startsWith('video/') || /\.(mp4|mov|webm)$/i.test(file.name || '');
}

async function prepareFile(file) {
  if (isVideo(file)) {
    if (file.size > 30 * 1024 * 1024) {
      throw new Error('影片太大，請控制在 30MB 以內（約 1080p 10–20 秒）');
    }
    return { name: file.name, type: file.type || 'video/mp4', dataBase64: await blobToBase64(file) };
  }
  return preparePhoto(file);
}

async function preparePhoto(file) {
  // 先在手機端縮小並轉 JPEG，避免 Apps Script 請求過大，也讓 Drive 照片大小一致。
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const maxSide = 1920;
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    if (bitmap.close) bitmap.close();

    let quality = 0.84;
    let blob = await canvasToBlob(canvas, quality);
    while (blob.size > 1800 * 1024 && quality > 0.55) {
      quality -= 0.1;
      blob = await canvasToBlob(canvas, quality);
    }
    return {
      name: file.name.replace(/\.[^.]+$/, '') + '.jpg',
      type: 'image/jpeg',
      dataBase64: await blobToBase64(blob),
    };
  } catch (_) {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('這張照片無法在此裝置壓縮且檔案太大');
    }
    return { name: file.name, type: file.type || 'image/jpeg', dataBase64: await blobToBase64(file) };
  }
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('照片壓縮失敗')), 'image/jpeg', quality);
  });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('讀取照片失敗'));
    reader.readAsDataURL(blob);
  });
}

async function saveRecord(stopId, patch) {
  records[profile] = records[profile] || {};
  records[profile][stopId] = { ...myRecord(stopId), ...patch };
  try {
    const result = await api('saveRecord', { profile, stopId, ...patch });
    records[profile][stopId] = result.record;
  } catch (e) {
    toast('儲存失敗：' + e.message);
  }
}

async function openViewer(photo) {
  viewerPhoto = photo;
  $('viewer').hidden = false;
  $('viewerName').textContent = photo.name;
  $('viewerImage').removeAttribute('src');
  $('viewerImage').hidden = true;
  const vv = $('viewerVideo');
  vv.pause(); vv.removeAttribute('src'); vv.load(); vv.hidden = true;
  $('viewerStatus').textContent = '載入中…';
  $('viewerDelete').disabled = true;
  try {
    const result = await api('getPhoto', { fileId: photo.id });
    if (!viewerPhoto || viewerPhoto.id !== photo.id) return;
    if (isVideo(result.photo)) {
      vv.src = result.photo.dataUrl;
      vv.hidden = false;
    } else {
      $('viewerImage').src = result.photo.dataUrl;
      $('viewerImage').hidden = false;
    }
    $('viewerStatus').textContent = '';
    $('viewerDelete').disabled = false;
  } catch (e) {
    $('viewerStatus').textContent = '載入失敗：' + e.message;
  }
}

function closeViewer() {
  viewerPhoto = null;
  $('viewer').hidden = true;
  $('viewerImage').removeAttribute('src');
  const vv = $('viewerVideo');
  vv.pause(); vv.removeAttribute('src'); vv.load();
}

async function deleteViewerPhoto() {
  if (!viewerPhoto) return;
  if (!window.confirm(`刪除「${viewerPhoto.name}」？\n檔案會移到 Google Drive 垃圾桶。`)) return;
  const deleting = viewerPhoto;
  $('viewerDelete').disabled = true;
  try {
    await api('deletePhoto', { fileId: deleting.id });
    photos = photos.filter(p => p.id !== deleting.id);
    closeViewer();
    await renderDay();
    toast('已刪除');
  } catch (e) {
    $('viewerDelete').disabled = false;
    toast('刪除失敗：' + e.message);
  }
}

async function copyRecap() {
  const day = DATA.days[dayIndex];
  const btn = $('copyRecap');
  btn.disabled = true;
  btn.textContent = '送出中…';
  try {
    const r = await api('requestRecap', { profile, date: day.date });
    toast(r.recap && r.recap.sent ? '已送出，當日影片會提供給 Sinfy' : '今天已經送出過了，影片會提供給 Sinfy');
  } catch (e) {
    toast('送出失敗：' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '今日回顧';
  }
}

init().catch(e => {
  $('gateStatus').textContent = '載入失敗：' + e.message;
});

async function copyRecapText() {
  const day = DATA.days[dayIndex];
  const lines = [`【${day.date.slice(5).replace('-', '/')}（${day.weekday}）${day.title}】${profileName(profile)} 的紀錄`];
  for (const stop of day.stops) {
    const rec = myRecord(stop.id);
    const media = photosFor(day, stop);
    const nv = media.filter(isVideo).length;
    const np = media.length - nv;
    const mediaText = [np ? `照片 ${np} 張` : '', nv ? `影片 ${nv} 支` : ''].filter(Boolean).join('、');
    lines.push(`${rec.checked ? '✓' : '○'} ${stop.title}${mediaText ? `（${mediaText}）` : ''}${rec.note ? ` — ${rec.note}` : ''}`);
  }
  const freeRec = myRecord(`free-${day.date}`);
  const freeMedia = photosFor(day, { title: '自由發揮' });
  if (freeRec.note || freeMedia.length) {
    const nv = freeMedia.filter(isVideo).length;
    const np = freeMedia.length - nv;
    const mediaText = [np ? `照片 ${np} 張` : '', nv ? `影片 ${nv} 支` : ''].filter(Boolean).join('、');
    lines.push(`自由發揮${mediaText ? `（${mediaText}）` : ''}${freeRec.note ? ` — ${freeRec.note}` : ''}`);
  }
  lines.push(`住：${day.stay}`);
  lines.push(`請依這個結果，幫我做今天的短影片回顧。照片在 Google Drive「${DATA.folderName || '家人行程照片'}」資料夾，檔名格式 YYYY-MM-DD_名字_活動名稱_序號.jpg/mp4，請讀全家人的照片和影片。`);
  try {
    await navigator.clipboard.writeText(lines.join('\n'));
    toast('已複製，貼給 Muse 就好');
  } catch (_) {
    toast('複製失敗，請手動選取');
  }
}

const WEATHER_PLACES = {
  '2027-01-29': ['台北', 25.03, 121.56], '2027-01-30': ['雪梨', -33.87, 151.21],
  '2027-01-31': ['藍山', -33.71, 150.31], '2027-02-01': ['Goulburn', -34.75, 149.72],
  '2027-02-02': ['坎培拉', -35.28, 149.13], '2027-02-03': ['坎培拉', -35.28, 149.13],
  '2027-02-04': ['Jindabyne', -36.42, 148.62], '2027-02-05': ['Kosciuszko', -36.45, 148.26],
  '2027-02-06': ['Narooma', -36.22, 150.13], '2027-02-07': ['Nowra', -34.88, 150.60],
  '2027-02-08': ['雪梨', -33.87, 151.21], '2027-02-09': ['雪梨', -33.87, 151.21],
  '2027-02-10': ['台北', 25.03, 121.56]
};
const WEATHER_TEXT = {0:'晴',1:'大致晴',2:'多雲',3:'陰',45:'霧',48:'霧',51:'毛毛雨',53:'毛毛雨',55:'毛毛雨',61:'小雨',63:'雨',65:'大雨',71:'小雪',73:'雪',75:'大雪',80:'陣雨',81:'陣雨',82:'強陣雨',95:'雷雨',96:'雷雨',99:'雷雨'};
async function loadWeather(day) {
  const place = WEATHER_PLACES[day.date];
  const chip = $('weatherChip');
  if (!place || !chip) return;
  const daysAhead = Math.round((new Date(day.date + 'T00:00:00') - new Date(new Date().toLocaleDateString('en-CA') + 'T00:00:00')) / 86400000);
  if (daysAhead > 15) { chip.textContent = `${place[0]}天氣：出發前兩週顯示`; return; }
  if (daysAhead < -7) { chip.textContent = `${place[0]}天氣：—`; return; }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place[1]}&longitude=${place[2]}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&start_date=${day.date}&end_date=${day.date}`;
    const r = await fetch(url);
    const j = await r.json();
    const d = j.daily;
    if (!d || !d.time || !d.time.length) throw new Error('no data');
    const rain = d.precipitation_probability_max && d.precipitation_probability_max[0] != null ? `，降雨 ${d.precipitation_probability_max[0]}%` : '';
    chip.textContent = `${place[0]} ${WEATHER_TEXT[d.weather_code[0]] || ''} ${Math.round(d.temperature_2m_min[0])}–${Math.round(d.temperature_2m_max[0])}°C${rain}`;
  } catch (_) {
    chip.textContent = `${place[0]}天氣：暫時查不到`;
  }
}

async function loadRecapDownloads(day) {
  const box = $('recapDownloads');
  box.innerHTML = '';
  try {
    const r = await api('listRecapVideos', { date: day.date });
    (r.videos || []).forEach((v, i) => {
      const a = document.createElement('a');
      a.className = 'recap-download';
      a.href = v.downloadUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = `下載當日影片${r.videos.length > 1 ? ' ' + (i + 1) : ''}`;
      box.appendChild(a);
    });
  } catch (_) {}
}
