/* ── 운동 중 기록 자동 저장 / 복원 ─────────────────────────────── */
// 운동 화면의 입력값(세트·무게·휴식·메모 등)은 원래 앱 메모리에만 있어서 앱이 새로 켜지면 사라졌다.
// Z 플립 외부화면 ↔ 펼친 화면 전환이나 실수로 앱을 닫는 경우를 대비해 localStorage 한 칸에 계속 저장한다.
//
// localStorage
//   gc_wip = { savedAt, date, missionData, exercises, programName, isFreeWorkout,
//              skipped, doneCards, completedCards, collapsedCards,
//              repsData, weightData, restData, memoData, condition }
//
// 저장: 운동 화면(dashboard)이 열려 있는 동안 입력·클릭이 있을 때마다 0.3초 묶어서, 그리고 앱이 가려질 때.
// 삭제: 운동 완료 저장 성공(js/complete.js) / 홈 배너의 "버리기".
// 복원: 홈(js/landing.js)과 외부화면(js/cover-mode.js)의 "이어서 하기" 배너.

const WIP_KEY = 'gc_wip';
const WIP_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;   // 2일 지난 기록은 버린다
let wipActive = false;    // 지금 진행 중인 운동을 저장해야 하는지 (시작·복원 시 true, 완료 시 false)
let _wipTimer = null;

function isWorkoutOpen() {
  return pageStack.some(p => p.pageId === 'dashboard');
}

function saveWipNow() {
  clearTimeout(_wipTimer);
  if (!wipActive || !missionData || !isWorkoutOpen()) return;
  const condEl = document.getElementById('condition');
  const data = {
    savedAt: Date.now(),
    date: missionData.date,
    missionData, exercises, programName, isFreeWorkout,
    skipped, doneCards, completedCards, collapsedCards,
    repsData, weightData, restData, memoData,
    condition: condEl ? condEl.value : '',
  };
  try { localStorage.setItem(WIP_KEY, JSON.stringify(data)); } catch {}
}
function scheduleSaveWip() {
  if (!wipActive) return;
  clearTimeout(_wipTimer);
  _wipTimer = setTimeout(saveWipNow, 300);
}

// 운동 시작(새 운동) — 이전 진행 기록을 덮어쓴다
function beginWip() {
  wipActive = true;
  saveWipNow();
}
// 운동 완료 저장 성공 / 버리기
function clearWip() {
  wipActive = false;
  clearTimeout(_wipTimer);
  try { localStorage.removeItem(WIP_KEY); } catch {}
}

function readWip() {
  try {
    const raw = localStorage.getItem(WIP_KEY);
    if (!raw) return null;
    const w = JSON.parse(raw);
    if (!w || !w.missionData || !Array.isArray(w.exercises) || Date.now() - (w.savedAt || 0) > WIP_MAX_AGE_MS) {
      localStorage.removeItem(WIP_KEY);
      return null;
    }
    return w;
  } catch { return null; }
}

// 배너에 쓸 한 줄 요약: "가슴/어깨 스트렝스 · 2/3 종목 · 7세트 기록"
function wipSummary(w) {
  let doneEx = 0, setCount = 0;
  w.exercises.forEach(ex => {
    if (w.completedCards?.[ex.id] || w.doneCards?.[ex.id]) doneEx++;
    const keys = ex.isSuperset ? (ex.subExercises || []).map((_, si) => `${ex.id}_${si}`) : [ex.id];
    keys.forEach(k => { Object.values(w.repsData?.[k] || {}).forEach(v => { if (v) setCount++; }); });
  });
  return `${escXml(w.programName || '운동')} · ${doneEx}/${w.exercises.length} 종목 · ${setCount}세트 기록`;
}

// 홈 배너 (외부화면도 같은 HTML에 큰 클래스를 덧입혀 쓴다)
function renderWipBanner() {
  const w = readWip();
  if (!w || isWorkoutOpen()) return '';
  return `
    <div class="wip-banner">
      <div class="wip-banner-title">🔄 진행 중인 운동이 있어요</div>
      <div class="wip-banner-sub">${wipSummary(w)}</div>
      <div class="wip-banner-btns">
        <button class="wip-btn-resume" onclick="resumeWip()">이어서 하기</button>
        <button class="wip-btn-discard" onclick="discardWip()">버리기</button>
      </div>
    </div>`;
}
function refreshWipBannerSlot() {
  const slot = document.getElementById('wip-banner-slot');
  if (slot) slot.innerHTML = renderWipBanner();
}

function resumeWip() {
  const w = readWip();
  if (!w) { refreshWipBannerSlot(); return; }
  missionData    = w.missionData;
  exercises      = w.exercises;
  programName    = w.programName || '';
  isFreeWorkout  = !!w.isFreeWorkout;
  skipped        = w.skipped || {};
  doneCards      = w.doneCards || {};
  completedCards = w.completedCards || {};
  collapsedCards = w.collapsedCards || {};
  repsData       = w.repsData || {};
  weightData     = w.weightData || {};
  restData       = w.restData || {};
  memoData       = w.memoData || {};
  editingCards = {}; showAddForm = false; introText = null;
  pushPage('dashboard');
  renderMain();
  const condEl = document.getElementById('condition');
  if (condEl) condEl.value = w.condition || '';
  wipActive = true;
  if (typeof syncCoverMode === 'function') syncCoverMode(true);
}

function discardWip() {
  if (!confirm('진행 중이던 운동 기록을 버릴까요? 되돌릴 수 없어요.')) return;
  clearWip();
  refreshWipBannerSlot();
  if (typeof syncCoverMode === 'function') syncCoverMode(true);
}

// 운동 화면 안에서 일어나는 입력·클릭은 전부 여기서 저장 예약 (각 입력 함수를 일일이 고치지 않기 위함).
// 클릭은 핸들러가 상태를 바꾼 뒤에 저장되도록 debounce 뒤에 읽는다.
document.addEventListener('input', () => { if (wipActive && isWorkoutOpen()) scheduleSaveWip(); }, true);
document.addEventListener('click', () => { if (wipActive && isWorkoutOpen()) scheduleSaveWip(); }, true);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveWipNow(); });
window.addEventListener('pagehide', saveWipNow);
