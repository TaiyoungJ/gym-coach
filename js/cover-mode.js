/* ── Z 플립 외부화면 "운동 중 모드" ─────────────────────────────── */
// 외부화면(isCover(), js/state.js)에서는 기존 화면 위에 전용 판(#cover-root)을 덮어 띄운다.
//   · 운동 중이 아니면: 이어서 하기 배너 / 오늘 루틴 + 운동 시작 버튼
//   · 운동 중이면: 한 번에 운동 하나 — 세트 무게·횟수 [−][+], 세트 완료, 휴식 [−][+], 메모
// 기록은 펼친 화면과 같은 변수(repsData, weightData, restData, memoData)에 바로 쓰므로
// 펼치면 renderCards() 한 번으로 그대로 이어진다. 저장(onComplete) 형식은 바뀌지 않는다.
// 운동 추가·편집·순서·컨디션·운동 완료(저장)는 펼친 화면에서 한다.

let coverOn       = false;
let coverExIdx    = -1;    // 보고 있는 운동 (exercises 인덱스). -1 = 아직 안 고름
let coverSetByEx  = {};    // 운동 id → 지금 기록할 세트 번호 (sets+1 = 모든 세트 완료)
let coverDraft    = {};    // `${기록키}|${세트}` → { w, r } — 세트 완료 전 [−][+]로 고르는 값
let coverMemoKey  = null;  // 메모 편집 중인 memoData 키 (null = 닫힘)

const COVER_W_STEP = 2.5;   // 무게 ±kg
const COVER_REST_STEP = 15; // 휴식 ±초
const COVER_REST_DEFAULT = 90;

function getCoverRoot() {
  let root = document.getElementById('cover-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'cover-root';
    document.body.appendChild(root);
  }
  return root;
}

// 화면 상태에 맞춰 켜고 끈다. force = 상태가 같아도 (켜져 있으면) 다시 그리기.
function syncCoverMode(force) {
  const now = isCover();
  if (now === coverOn && !force) return;
  const was = coverOn;
  coverOn = now;
  document.documentElement.classList.toggle('cover-on', coverOn);
  const root = getCoverRoot();
  if (coverOn) {
    renderCover();
  } else {
    root.innerHTML = '';
    coverMemoKey = null;
    // 외부화면에서 입력한 값을 펼친 운동 화면에 반영
    if (was && isWorkoutOpen() && document.getElementById('cards')) renderCards();
  }
}

// 미션을 받아 왔을 때 등 — 운동 중이 아닐 때만 외부화면 첫 화면을 다시 그린다
function refreshCoverLanding() {
  if (coverOn && !isWorkoutOpen()) renderCover();
}

function renderCover() {
  if (!coverOn) return;
  const root = getCoverRoot();
  if (coverMemoKey !== null && isWorkoutOpen()) { root.innerHTML = buildCoverMemo(); afterCoverMemoRender(); return; }
  root.innerHTML = isWorkoutOpen() ? buildCoverWorkout() : buildCoverLanding();
}

/* ── 운동 시작 전 ─────────────────────────────────────────────── */
function buildCoverLanding() {
  const now = new Date();
  const head = `<div class="cv-landing-head">🏋️ ${now.getMonth() + 1}월 ${now.getDate()}일</div>`;
  const wip = renderWipBanner();
  if (wip) return `<div class="cv-landing">${head}<div class="cv-wip">${wip}</div></div>`;

  let body;
  if (localStorage.getItem('gc_done_' + toIso(now))) {
    body = `<div class="cv-msg-big" style="color:var(--green)">✅ 오늘 운동 완료!</div>
            <div class="cv-msg-sub">수고했어요 💪</div>`;
  } else if (!getDaySwap() && isRestDayToday()) {
    body = `<div class="cv-msg-big">💤 오늘은 쉬는 날</div>
            <button class="cv-ghost-btn" onclick="startWorkout()">그래도 시작하기</button>`;
  } else if (missionLoading) {
    body = `<div class="cv-msg-sub">오늘의 운동 불러오는 중…</div>`;
  } else if (!missionCache || missionCache.error) {
    body = `<div class="cv-msg-sub">오늘의 운동을 불러오지 못했어요.<br>폰을 펼쳐서 확인해 주세요.</div>`;
  } else {
    const rName = missionCache.routineName || '';
    const display = rName.includes(':') ? rName.split(':').slice(1).join(':').trim() : rName;
    const count = missionCache.exercises?.length || 0;
    body = `<div class="cv-routine">${escXml(display || '오늘의 운동')}</div>
            <div class="cv-msg-sub">${count}개 운동</div>
            <button class="cv-start-btn" onclick="startWorkout()">운동 시작 →</button>
            <button class="cv-ghost-btn" onclick="startFreeWorkout()">🏃 자유 운동</button>`;
  }
  return `<div class="cv-landing">${head}${body}</div>`;
}

/* ── 운동 중: 공통 도우미 ─────────────────────────────────────── */
function coverNavIdxs() {
  return exercises.map((ex, i) => i).filter(i => !skipped[exercises[i].id]);
}
// 기록 키 목록 — 일반 운동은 [id], 슈퍼세트는 [`id_0`, `id_1`, …] (cards.js 와 같은 규칙)
function coverKeys(ex) {
  return ex.isSuperset ? (ex.subExercises || []).map((_, si) => `${ex.id}_${si}`) : [ex.id];
}
function coverSetDone(ex, s) {
  return coverKeys(ex).every(k => !!repsData[k]?.[s]);
}
function coverFirstOpenSet(ex) {
  for (let s = 1; s <= ex.sets; s++) if (!coverSetDone(ex, s)) return s;
  return ex.sets + 1;
}
function coverAllSetsDone(ex) { return coverFirstOpenSet(ex) > ex.sets; }
function coverCurSet(ex) {
  const s = coverSetByEx[ex.id];
  return (s >= 1 && s <= ex.sets + 1) ? s : coverFirstOpenSet(ex);
}
function coverEnsureIdx() {
  const nav = coverNavIdxs();
  if (!nav.length) { coverExIdx = -1; return; }
  if (nav.includes(coverExIdx)) return;
  // 처음 열 때: 아직 끝나지 않은 첫 운동
  coverExIdx = nav.find(i => !completedCards[exercises[i].id] && !coverAllSetsDone(exercises[i])) ?? nav[0];
}
function coverNum(v) {
  const n = parseFloat(v);
  return isNaN(n) ? null : n;
}
function coverFmtNum(n) { return String(Math.round(n * 100) / 100); }

// 세트 s 의 [−][+] 값: 초안 → 이미 입력한 값 → 직전 세트 값 → 목표값
function coverGetDraft(ex, key, s, target) {
  const dk = `${key}|${s}`;
  if (coverDraft[dk]) return coverDraft[dk];
  const pick = (store, fallback) => {
    const cur = coverNum(store[key]?.[s]);
    if (cur !== null && store[key]?.[s] !== '') return cur;
    const prev = coverNum(store[key]?.[s - 1]);
    if (s > 1 && prev !== null && store[key]?.[s - 1] !== '') return prev;
    return fallback;
  };
  const d = {
    w: pick(weightData, target.targetWeight || 0),
    r: pick(repsData, target.targetReps || 10),
  };
  coverDraft[dk] = d;
  return d;
}

// 휴식: 입력한 값이 있으면 그 값, 없으면 지난 기록 → 1:30 을 흐리게 제안 (누르기 전엔 저장 안 함)
function coverRestSecs(ex) {
  const r = restData[ex.id];
  if (r && (r.min || r.sec)) return { secs: (parseInt(r.min) || 0) * 60 + (parseInt(r.sec) || 0), set: true };
  const last = ex.isSuperset ? ex.subExercises?.[0]?.lastDetail?.rest : ex.lastDetail?.rest;
  const m = String(last || '').trim().match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if (m) {
    const secs = m[3] !== undefined ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : (+m[1]) * 60 + (+m[2]);
    if (secs > 0) return { secs, set: false };
  }
  return { secs: COVER_REST_DEFAULT, set: false };
}
function coverFmtRest(secs) { return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`; }

/* ── 운동 중 화면 ─────────────────────────────────────────────── */
function buildCoverWorkout() {
  coverEnsureIdx();
  if (coverExIdx < 0) {
    return `<div class="cv-landing"><div class="cv-msg-big">아직 운동이 없어요</div>
            <div class="cv-msg-sub">폰을 펼쳐서 운동을 추가해 주세요.</div></div>`;
  }
  const ex  = exercises[coverExIdx];
  const nav = coverNavIdxs();
  const pos = nav.indexOf(coverExIdx);
  const s   = coverCurSet(ex);

  const name = escXml(ex.displayName || ex.name);
  const target = ex.isSuperset
    ? `⚡ 슈퍼세트 · ${ex.sets}세트`
    : `🎯 ${ex.targetWeight || 0}kg × ${ex.targetReps || '-'}회 × ${ex.sets}세트`;
  const top = `
    <div class="cv-top">
      <button class="cv-arrow" onclick="coverMove(-1)" ${pos <= 0 ? 'disabled' : ''}>◀</button>
      <div class="cv-title">
        <div class="cv-name"><span class="cv-pos">${pos + 1}/${nav.length}</span>${name}</div>
        <div class="cv-target">${target}</div>
      </div>
      <button class="cv-arrow" onclick="coverMove(1)" ${pos >= nav.length - 1 ? 'disabled' : ''}>▶</button>
    </div>`;

  return ex.isSuperset ? top + buildCoverSuperset(ex, s) : top + buildCoverSingle(ex, s);
}

function buildCoverDots(ex, cur) {
  let html = '';
  for (let i = 1; i <= ex.sets; i++) {
    const cls = i === cur ? 'cur' : (coverSetDone(ex, i) ? 'done' : '');
    html += `<button class="cv-dot ${cls}" onclick="coverPickSet(${i})">${i}</button>`;
  }
  const label = cur > ex.sets ? '모든 세트 완료' : `${cur}세트째`;
  return `<div class="cv-dots">${html}<span class="cv-dots-label">${label}</span></div>`;
}

function buildCoverStepper(label, valueHtml, minusCall, plusCall, extraCls = '', valueClick = '') {
  return `
    <div class="cv-stepper ${extraCls}">
      <span class="cv-step-label">${label}</span>
      <button class="cv-step-btn" onclick="${minusCall}">−</button>
      <span class="cv-step-val"${valueClick ? ` onclick="${valueClick}"` : ''}>${valueHtml}</span>
      <button class="cv-step-btn" onclick="${plusCall}">+</button>
    </div>`;
}

function buildCoverRest(ex) {
  const r = coverRestSecs(ex);
  const val = `<span class="${r.set ? '' : 'cv-suggest'}">${coverFmtRest(r.secs)}</span>`;
  return buildCoverStepper('휴식', val, `coverRest(-1)`, `coverRest(1)`, 'cv-rest', r.set ? '' : 'coverRest(0)');
}

function buildCoverWR(ex, key, target, s, subIdx) {
  if (s > ex.sets) return '';
  const d = coverGetDraft(ex, key, s, target);
  const st = setStatus(judgeItem(ex, ex.isSuperset ? target : undefined), s, d.r, d.w);
  const rCls = st === 'pass' ? 'cv-pass' : st === 'short' ? 'cv-short' : '';
  const k = typeof key === 'string' ? `'${key}'` : key;
  return buildCoverStepper('kg', coverFmtNum(d.w), `coverStep(${k},${s},'w',-1)`, `coverStep(${k},${s},'w',1)`)
       + buildCoverStepper('회', `<span class="${rCls}">${d.r}</span>`, `coverStep(${k},${s},'r',-1)`, `coverStep(${k},${s},'r',1)`);
}

function buildCoverMainBtn(ex, s) {
  if (s <= ex.sets) {
    const editing = coverSetDone(ex, s);
    return `<button class="cv-done-btn" onclick="coverCompleteSet()">${editing ? `✓ ${s}세트 수정` : `✓ ${s}세트 완료`}</button>`;
  }
  const nav = coverNavIdxs();
  const isLast = nav.indexOf(coverExIdx) >= nav.length - 1;
  if (completedCards[ex.id]) {
    return isLast
      ? `<div class="cv-finish-note">🎉 모든 운동 완료! 폰을 펼쳐서 마무리해 주세요</div>`
      : `<button class="cv-next-btn" onclick="coverMove(1)">다음 운동 ▶</button>`;
  }
  return `<button class="cv-next-btn" onclick="coverFinishExercise()">${isLast ? '✓ 운동 완료' : '✓ 완료 · 다음 운동 ▶'}</button>`;
}

function coverMemoBtn(key, label) {
  const k = typeof key === 'string' ? `'${key}'` : key;
  const memo = (memoData[key] || '').trim();
  const preview = memo ? escXml(memo.split('\n')[0]) : '';
  return `<button class="cv-memo-btn${memo ? ' has' : ''}" onclick="coverOpenMemo(${k})">📝 ${label}${preview ? `<span class="cv-memo-preview">${preview}</span>` : ''}</button>`;
}

function buildCoverSingle(ex, s) {
  const last = ex.lastRecord ? `<div class="cv-last">지난: ${escXml(ex.lastRecord)}</div>` : '';
  return `
    <div class="cv-body cv-two">
      <div class="cv-col">
        ${buildCoverDots(ex, s)}
        ${buildCoverWR(ex, ex.id, ex, s, -1)}
        ${buildCoverMainBtn(ex, s)}
      </div>
      <div class="cv-col cv-col-side">
        ${buildCoverRest(ex)}
        ${coverMemoBtn(ex.id, '메모')}
        ${last}
      </div>
    </div>`;
}

// 슈퍼세트: 🅐·🅑 블록을 위아래로 쌓고 스크롤
function buildCoverSuperset(ex, s) {
  const labels = ['🅐', '🅑', '🅒'];
  const blocks = (ex.subExercises || []).map((sub, si) => {
    const key = `${ex.id}_${si}`;
    return `
      <div class="cv-sub">
        <div class="cv-sub-head">
          <span class="cv-sub-name">${labels[si] || ''} ${escXml(sub.displayName || sub.name)}</span>
          <span class="cv-sub-target">🎯 ${sub.targetWeight || 0}kg × ${sub.targetReps || '-'}회</span>
        </div>
        <div class="cv-sub-row">
          <div class="cv-sub-wr">${buildCoverWR(ex, key, sub, s, si)}</div>
          ${coverMemoBtn(key, '메모')}
        </div>
      </div>`;
  }).join('');
  return `
    <div class="cv-body cv-scroll" id="cvScroll">
      <div class="cv-ss-bar">${buildCoverDots(ex, s)}${buildCoverRest(ex)}</div>
      ${blocks}
      ${buildCoverMainBtn(ex, s)}
    </div>`;
}

/* ── 운동 중 동작 ─────────────────────────────────────────────── */
function coverRerender() {
  const sc = document.getElementById('cvScroll');
  const top = sc ? sc.scrollTop : 0;
  renderCover();
  const sc2 = document.getElementById('cvScroll');
  if (sc2) sc2.scrollTop = top;
}

function coverMove(dir) {
  const nav = coverNavIdxs();
  const pos = nav.indexOf(coverExIdx);
  const next = nav[pos + dir];
  if (next === undefined) return;
  coverExIdx = next;
  coverDraft = {};
  renderCover();
}

function coverPickSet(s) {
  const ex = exercises[coverExIdx];
  if (!ex) return;
  coverSetByEx[ex.id] = s;
  coverRerender();
}

function coverStep(key, s, field, dir) {
  const ex = exercises[coverExIdx];
  const d = coverDraft[`${key}|${s}`];
  if (!ex || !d) return;
  if (field === 'w') d.w = Math.max(0, Math.round((d.w + dir * COVER_W_STEP) * 100) / 100);
  else d.r = Math.max(0, d.r + dir);
  coverRerender();
}

function coverRest(dir) {
  const ex = exercises[coverExIdx];
  if (!ex) return;
  const cur = coverRestSecs(ex).secs;
  const secs = Math.max(0, Math.min(3600, cur + dir * COVER_REST_STEP));
  restData[ex.id] = { min: String(Math.floor(secs / 60)), sec: String(secs % 60) };
  coverRerender();
}

// 세트 완료: 초안 값을 기록 변수에 쓰고 다음 빈 세트로
function coverCompleteSet() {
  const ex = exercises[coverExIdx];
  if (!ex) return;
  const s = coverCurSet(ex);
  if (s > ex.sets) return;
  const targets = ex.isSuperset ? ex.subExercises : [ex];
  coverKeys(ex).forEach((key, i) => {
    const d = coverGetDraft(ex, key, s, targets[i]);
    if (!weightData[key]) weightData[key] = {};
    if (!repsData[key])   repsData[key]   = {};
    weightData[key][s] = coverFmtNum(d.w);
    repsData[key][s]   = String(d.r);
  });
  coverDraft = {};   // 다음 세트는 방금 값(직전 세트)에서 시작
  if (coverAllSetsDone(ex)) doneCards[ex.id] = true;
  coverSetByEx[ex.id] = coverFirstOpenSet(ex);
  renderCover();   // 슈퍼세트는 다음 라운드를 🅐부터 하도록 맨 위로
}

// 모든 세트를 마친 운동을 완료 처리(펼친 화면의 "✓ 운동 완료"와 같음)하고 다음 운동으로
function coverFinishExercise() {
  const ex = exercises[coverExIdx];
  if (!ex) return;
  completedCards[ex.id] = true;
  collapsedCards[ex.id] = true;
  const nav = coverNavIdxs();
  const next = nav[nav.indexOf(coverExIdx) + 1];
  if (next !== undefined) { coverExIdx = next; coverDraft = {}; }
  renderCover();
}

/* ── 메모 (키보드가 떠도 보이도록 화면 맨 위에 입력칸만) ─────────── */
function coverOpenMemo(key) {
  coverMemoKey = key;
  renderCover();
}
function coverCloseMemo() {
  const ta = document.getElementById('cvMemoInput');
  if (ta) { memoData[coverMemoKey] = ta.value; ta.blur(); }
  coverMemoKey = null;
  scheduleSaveWip();
  renderCover();
}
function coverMemoTitle(key) {
  const ex = exercises[coverExIdx];
  if (!ex) return '메모';
  if (typeof key === 'string' && key.includes('_')) {
    const si = parseInt(key.split('_')[1]);
    const sub = ex.subExercises?.[si];
    return `${['🅐', '🅑', '🅒'][si] || ''} ${escXml(sub?.displayName || sub?.name || '')}`;
  }
  return escXml(ex.displayName || ex.name);
}
function buildCoverMemo() {
  const k = coverMemoKey;
  return `
    <div class="cv-memo" id="cvMemo">
      <div class="cv-memo-head">
        <span class="cv-memo-title">📝 ${coverMemoTitle(k)}</span>
        <button class="cv-memo-done" onclick="coverCloseMemo()">완료</button>
      </div>
      <textarea class="cv-memo-input" id="cvMemoInput" placeholder="특이사항, 느낌 등…"
        oninput="memoData[coverMemoKey]=this.value">${escXml(memoData[k] || '')}</textarea>
    </div>`;
}
function fitCoverMemo() {
  const el = document.getElementById('cvMemo');
  if (!el) return;
  const vv = window.visualViewport;
  el.style.height = (vv ? vv.height : window.innerHeight) + 'px';
}
function afterCoverMemoRender() {
  fitCoverMemo();
  const ta = document.getElementById('cvMemoInput');
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
if (window.visualViewport) window.visualViewport.addEventListener('resize', fitCoverMemo);
// 접기·펼치기: resize 이벤트(js/init.js)와 별도로 외부화면 조건 자체의 변화도 듣는다 (어느 쪽이 먼저 와도 한 번만 동작)
window.matchMedia(COVER_MQ).addEventListener('change', () => syncCoverMode());
