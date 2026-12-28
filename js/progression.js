/* ── 이중 진행 판정 (단계식 + 혼합형) ─────────────────────── */
// 루틴 문서의 {8~10, 메인} 표기(GAS → repRange, isMain)가 있는 종목만 판정한다.
// 세트를 앞쪽 "목표 세트"(단계 목표를 전부 채워야 함)와 뒤쪽 "방지턱 세트"(바닥만 지키면 됨)로 나눈다.
// 규칙 값은 설정 화면 "📈 진행 판정"(getSettings().progression, 기기별 저장)을 따른다.
//   · 판정 기능을 끄면 isJudged() 가 false → 카드 표시·메모 [판정]·메인 화면 목록이 모두 꺼진다
//   · 단계 목표 = 목표치 시트의 목표 횟수(targetReps), 바닥 = 목표 × 바닥 비율 반올림 (기본 80%)
//   · 목표 세트 수 = 메인/보조 × 2~5세트 표 값 (1세트는 1, 6세트 이상은 5세트 칸의 방지턱 수 유지)
//   · 목표 무게보다 낮춘 세트는 횟수와 상관없이 미달
//   · 디로드 종목(목표치 메모에 "디로드", GAS → deload)은 판정하지 않고 메모 맨 윗줄에 [디로드] 를 남긴다.
//     GAS 가 이 표시를 보고 "지난 기록"에서 디로드 기록을 건너뛴다.
//
// item = { sets, isMain, repRange: {low, high}, targetReps, targetWeight }
//   슈퍼세트 서브 종목은 sets 가 없으므로 상위 카드의 sets 를 넣어서 넘긴다.
//
// localStorage
//   gc_judge_<날짜> = [{ name, kind, next, icon, text }]  — 메인 화면 "오늘 운동 완료!" 카드에 그날 하루만 표시

function progressionOpts() {
  return getSettings().progression;
}
function isJudged(item) {
  return !!(item && !item.deload && item.repRange && item.targetReps > 0 && item.sets > 0 && progressionOpts().enabled);
}
function floorReps(target) {
  return Math.round(target * progressionOpts().floorPct / 100);
}
function goalSetCount(sets, isMain) {
  if (sets <= 1) return 1;
  const table = progressionOpts().goalSets[isMain ? 'main' : 'aux'];
  if (sets <= 5) return Math.min(sets, Math.max(1, Number(table[sets]) || 1));
  return Math.max(1, sets - (5 - Math.min(5, Number(table[5]) || 1)));   // 6세트 이상: 방지턱 수는 5세트와 같게
}
function isFloorSet(item, setNum) {
  return setNum > goalSetCount(item.sets, item.isMain);
}

// 세트 입력칸 placeholder — 목표 세트 "9", 방지턱 세트 "7~9"
function setPlaceholder(item, setNum) {
  if (!isJudged(item)) return item.targetReps || '-';
  return isFloorSet(item, setNum) ? `${floorReps(item.targetReps)}~${item.targetReps}` : item.targetReps;
}

// 세트 하나의 통과 여부 — 'pass' | 'short' | null(판정 안 함/미입력)
function setStatus(item, setNum, repsVal, weightVal) {
  if (!isJudged(item) || repsVal === '' || repsVal === undefined || repsVal === null) return null;
  const reps   = parseInt(repsVal) || 0;
  const weight = (weightVal === '' || weightVal === undefined || weightVal === null) ? item.targetWeight : parseFloat(weightVal);
  if ((item.targetWeight || 0) > 0 && weight < item.targetWeight) return 'short';
  const need = isFloorSet(item, setNum) ? floorReps(item.targetReps) : item.targetReps;
  return reps >= need ? 'pass' : 'short';
}

// 카드 상단 "범위 8~10 · 2단계 / 3단계"
function stageLabel(item) {
  if (item && item.deload) return '🌿 디로드 · 오늘은 가볍게';
  if (!isJudged(item)) return '';
  const { low, high } = item.repRange;
  const total = high - low + 1;
  const stage = Math.min(total, Math.max(1, item.targetReps - low + 1));
  if (item.targetReps >= high) return `범위 ${low}~${high} · 이번 주 다 채우면 증량 🔥`;
  return `범위 ${low}~${high} · ${stage}단계 / ${total}단계`;
}

// 종목 판정 — reps/weights 는 세트 순서대로 (미입력 = 0). 판정 대상이 아니면 null.
//   icon·text = 엑셀 메모 [판정] 용. 미달 이유는 ① 목표 세트 → ② 방지턱 세트 순서로 첫 번째 것만 적는다.
//   kind·next = 화면용 (renderJudgeSummary). 한 세트라도 무게를 낮췄으면 다른 미달보다 'weightCut' 이 우선.
function judgeExercise(item, reps, weights) {
  if (!isJudged(item)) return null;
  const target = item.targetReps;
  const goalN  = goalSetCount(item.sets, item.isMain);
  const keep   = `→ ${target}회 유지`;

  const check = (from, to, need, label) => {
    const lowW = [], shortR = [];
    for (let s = from; s <= to; s++) {
      const w = weights[s - 1];
      if ((item.targetWeight || 0) > 0 && w !== undefined && w < item.targetWeight) lowW.push(s);
      else if ((reps[s - 1] || 0) < need) shortR.push(s);
    }
    if (lowW.length) return `${lowW.join('·')}세트 무게 낮춤(${weights[lowW[0] - 1]}kg)`;
    if (shortR.length) return `${shortR.join('·')}세트 ${label} 미달`;
    return null;
  };

  const goalFail = check(1, goalN, target, '목표');
  const fail     = goalFail || check(goalN + 1, item.sets, floorReps(target), '바닥');
  if (fail) {
    const cut = (item.targetWeight || 0) > 0 && weights.slice(0, item.sets).some(w => w < item.targetWeight);
    return {
      kind: cut ? 'weightCut' : goalFail ? 'goalMiss' : 'floorMiss',
      next: `${target}회 그대로`,
      icon: '❌', text: `${fail} ${keep}`,
    };
  }
  if (target >= item.repRange.high) return {
    kind: 'up', next: `무게 한 칸↑ · ${item.repRange.low}회부터`,
    icon: '🎉', text: `상단 도달 → 무게 한 칸↑, ${item.repRange.low}회로 리셋`,
  };
  return { kind: 'pass', next: `${target + 1}회`, icon: '✅', text: `통과 → 다음 주 ${target + 1}회` };
}

/* ── 판정 화면 (완료 카드 · 홈 "오늘 운동 완료!" 카드 공용) ── */
// tag 가 true 인 종류는 종목명 옆에 라벨을 함께 보여준다 (⚠️ 가 두 가지 뜻이라 구분용)
const JUDGE_KINDS = {
  up:        { icon: '🎉', label: '증량' },
  pass:      { icon: '✅', label: '통과' },
  goalMiss:  { icon: '⚠️', label: '목표 미달', tag: true },
  weightCut: { icon: '⚠️', label: '중량 감축', tag: true },
  floorMiss: { icon: '🔁', label: '바닥 미달', tag: true },
};
function renderJudgeSummary(list) {
  if (!list.length) return '';
  const counts = Object.entries(JUDGE_KINDS).map(([kind, k]) => {
    const n = list.filter(j => j.kind === kind).length;
    return n ? `<span class="judge-count judge-${kind}">${k.icon} ${k.label} ${n}</span>` : '';
  }).join('');
  const deloadN = list.filter(j => j.kind === 'deload').length;
  const rows = list.filter(j => j.kind !== 'deload').map(j => {
    const k = JUDGE_KINDS[j.kind];
    // kind 가 없는 옛 형식(업데이트 당일에 이미 저장된 판정)은 문구 그대로
    if (!k) return `
      <div class="judge-row">
        <div class="judge-icon">${j.icon}</div>
        <div class="judge-body"><div class="judge-name">${escXml(j.name)}</div><div class="judge-old">${escXml(j.text)}</div></div>
      </div>`;
    return `
      <div class="judge-row judge-${j.kind}">
        <div class="judge-icon">${k.icon}</div>
        <div class="judge-body">
          <div class="judge-name">${escXml(j.name)}${k.tag ? ` <span class="judge-tag">${k.label}</span>` : ''}</div>
          <div class="judge-next"><span>다음</span> ${escXml(j.next)}</div>
        </div>
      </div>`;
  }).join('');
  return `
    <div class="judge-list">
      <div class="judge-title">📊 오늘의 판정</div>
      ${counts ? `<div class="judge-counts">${counts}</div>` : ''}
      ${rows}
      ${deloadN ? `<div class="judge-deload">🌿 디로드 ${deloadN}종목 · 오늘은 판정을 쉬어요</div>` : ''}
    </div>`;
}

// 메모 맨 윗줄에 판정을 넣는다. 직접 쓴 메모는 그 아래로.
function prependJudgeMemo(judge, memo) {
  if (!judge) return memo;
  const line = `[판정] ${judge.icon} ${judge.text}`;
  return memo ? `${line}\n${memo}` : line;
}

// 디로드 표시. 생략한 종목에도 붙인다 (GAS 가 그날 기록을 통째로 건너뛰도록).
function prependDeloadMemo(memo) {
  return memo ? `[디로드]\n${memo}` : '[디로드]';
}

function saveJudgements(dateIso, list) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && k.startsWith('gc_judge_') && k !== 'gc_judge_' + dateIso) localStorage.removeItem(k);
    }
    if (list.length) localStorage.setItem('gc_judge_' + dateIso, JSON.stringify(list));
    else localStorage.removeItem('gc_judge_' + dateIso);
  } catch {}
}
function readJudgements(dateIso = toIso(new Date())) {
  try {
    const raw = localStorage.getItem('gc_judge_' + dateIso);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}
