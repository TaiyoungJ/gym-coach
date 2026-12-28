/**
 * gym-coach Apps Script v2.2.0
 * ──────────────────────────────────────────────────────────
 * v2.2.0 변경사항:
 * - 루틴 문서 종목 줄의 {반복범위, 메인} 표기 파싱 (이중 진행 판정용)
 *   · 예: "2. O.H.P [바벨] (4) {8~10, 메인}", 슈퍼세트 서브 종목도 각각 {} 표기
 *   · getMission(): 종목/서브 종목에 repRange {low, high}, isMain 추가
 *
 * v2.1.0 변경사항:
 * - 신체 기록(계체) 추가: "(연도) 신체기록" 시트
 *   · getBodyLast(): 마지막 두 기록 { last, prev } 반환 (GET)
 *   · saveBodyRecord(): 한 줄 추가, 시트 없으면 헤더와 함께 생성 (POST)
 *
 * v2.0.0 변경사항:
 * - parseRoutineForDay(): [세부종목] 파싱 추가
 *   · 운동명 [세부종목] (세트수) 형식 지원
 *   · 슈퍼세트 서브 종목도 동일 형식 지원
 * - findTarget(): 운동명 + 세부종목 정확 매칭으로 단순화
 *   · 1단계: 운동명 + 세부종목 정확 매칭
 *   · 2단계: 운동명만 매칭 (세부종목 없는 종목 폴백)
 * - getMission(): findTarget() 호출 시 variation 인자 추가
 */

// ── 설정값 로드 ─────────────────────────────────────────────
function getProps() {
  const p = PropertiesService.getScriptProperties();
  return {
    token:           p.getProperty('SECRET_TOKEN'),
    spreadsheetId:   p.getProperty('SPREADSHEET_ID'),
    routineFileId:   p.getProperty('ROUTINE_FILE_ID'),
    claudeApiKey:    p.getProperty('CLAUDE_API_KEY'),
    workoutLogDocId: p.getProperty('WORKOUT_LOG_DOC_ID'),
  };
}

// ── JSON 응답 헬퍼 ──────────────────────────────────────────
function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── 연도별 시트 헬퍼 ────────────────────────────────────────
function yearSheetName(base, year) {
  return `(${year}) ${base}`;
}
function getYearSheet(ss, base, year) {
  return ss.getSheetByName(yearSheetName(base, year));
}
function getOrCreateYearSheet(ss, base, year) {
  const name = yearSheetName(base, year);
  return ss.getSheetByName(name) || ss.insertSheet(name);
}

// ── 이번 주 월~일 범위 계산 ─────────────────────────────────
function getThisWeekRange() {
  const today = new Date();
  const day   = today.getDay();
  const diffToMonday = (day === 0) ? -6 : 1 - day;
  const monday = new Date(today);
  monday.setDate(today.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const start = formatDate(monday);
  const end   = formatDate(sunday);
  return { start, end, range: `${start} ~ ${end}` };
}

// ── normDate ─────────────────────────────────────────────────
function normDate(val) {
  if (!val) return '';
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).trim();
}

// ── GET 핸들러 ──────────────────────────────────────────────
function doGet(e) {
  const props = getProps();
  if (e.parameter.token !== props.token) {
    return jsonResponse({ error: 'Unauthorized' });
  }
  try {
    const action = e.parameter.action;
    if (action === 'getMission') {
      // 🆕 테스트용 가짜 날짜 (예: &testDate=2026-07-03)
      const testDate = e.parameter.testDate || null;
      return jsonResponse(getMission(props, testDate));
    }
    if (action === 'getCoaching') {
      const type        = e.parameter.type;
      const rawData     = e.parameter.missionData;
      const missionData = rawData ? JSON.parse(decodeURIComponent(rawData)) : null;
      return jsonResponse(getCoaching(type, missionData, props));
    }
    if (action === 'checkWeekStatus') return jsonResponse(checkWeekStatus(props));
    if (action === 'getRoutineDoc')   return jsonResponse(getRoutineDoc(props));
    if (action === 'getBodyLast')     return jsonResponse(getBodyLast(props));
    if (action === 'searchHistory') {
      const params = {
        subAction:    e.parameter.subAction,
        day:          e.parameter.day,
        date:         e.parameter.date,
        exerciseName: e.parameter.exerciseName,
        variation:    e.parameter.variation,   // 🆕 동명 종목(데드리프트 등) 구분용 세부종목
        weeks:        e.parameter.weeks,
      };
      return jsonResponse(searchHistory(params, props));
    }
    return jsonResponse({ error: 'Unknown action: ' + action });
  } catch (err) {
    return jsonResponse({ error: err.message });
  }
}

// ── POST 핸들러 ─────────────────────────────────────────────
function doPost(e) {
  try {
    const body  = JSON.parse(e.postData.contents);
    const props = getProps();
    if (body.token !== props.token) return jsonResponse({ error: 'Unauthorized' });
    if (body.action === 'saveResult')      return jsonResponse(saveResult(body.data, props));
    if (body.action === 'getCoaching')     return jsonResponse(getCoaching(body.type, body.missionData, props));
    if (body.action === 'registerWeek')    return jsonResponse(registerWeek(props));
    if (body.action === 'saveWorkoutLog')  return jsonResponse(saveWorkoutLog(body.data, props));
    if (body.action === 'saveBodyRecord')  return jsonResponse(saveBodyRecord(body.data, props));
    return jsonResponse({ error: 'Unknown action: ' + body.action });
  } catch (err) {
    return jsonResponse({ error: err.message });
  }
}

// ── getMission ──────────────────────────────────────────────
// 🆕 testDate 인자 추가: 값이 있으면 "오늘"인 척 그 날짜를 사용
function getMission(props, testDate) {
  const today    = testDate ? new Date(testDate) : new Date();
  const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
  const dayKor   = dayNames[today.getDay()];
  const todayStr = testDate || formatDate(today);

  const mdContent = DriveApp.getFileById(props.routineFileId)
                            .getBlob()
                            .getDataAsString('UTF-8');
  const { routineName, exercises } = parseRoutineForDay(mdContent, todayStr, dayKor);

  if (exercises.length === 0) {
    return { date: todayStr, day: dayKor, routineName: '오늘은 쉬는 날', exercises: [], lastWeekLog: [] };
  }

  const ss         = SpreadsheetApp.openById(props.spreadsheetId);
  const targetRows = getThisWeekTargets(ss, todayStr);

  const enriched = exercises.map(ex => {
    if (ex.isSuperset) {
      return {
        name:         ex.name,
        variation:    ex.variation || '',
        sets:         ex.sets,
        tag:          ex.tag || null,
        isSuperset:   true,
        subExercises: ex.subExercises.map(sub => {
          const match = findTarget(targetRows, sub.name, sub.variation);
          return {
            name:         sub.name,
            variation:    sub.variation || '',
            bodyPart:     match ? String(match[2]).trim() : '',
            targetWeight: match ? Number(match[5]) : null,
            targetReps:   match ? Number(match[6]) : null,
            memo:         match ? String(match[7]).trim() : '',
            repRange:     sub.repRange || null,
            isMain:       !!sub.isMain,
          };
        }),
      };
    }
    const match = findTarget(targetRows, ex.name, ex.variation);
    return {
      name:         ex.name,
      variation:    ex.variation || '',
      sets:         ex.sets,
      tag:          ex.tag || null,
      isSuperset:   false,
      bodyPart:     match ? String(match[2]).trim() : '',
      targetWeight: match ? Number(match[5]) : null,
      targetReps:   match ? Number(match[6]) : null,
      memo:         match ? String(match[7]).trim() : '',
      repRange:     ex.repRange || null,
      isMain:       !!ex.isMain,
    };
  });

  const lastWeekLog = getLastSessionLog(ss, routineName, exercises);
  return { date: todayStr, day: dayKor, routineName, exercises: enriched, lastWeekLog };
}

// ── saveResult ──────────────────────────────────────────────
function saveResult(data, props) {
  const ss       = SpreadsheetApp.openById(props.spreadsheetId);
  const year     = new Date().getFullYear();
  const logSheet = getOrCreateYearSheet(ss, '운동결과', year);

  const { date, day, routineName, results } = data;

  results.forEach(r => {
    if (r.isSuperset && r.subResults) {
      r.subResults.forEach(sub => {
        logSheet.appendRow([
          date, day, routineName,
          sub.name,
          sub.variation || '',
          sub.weight    || 0,
          r.sets        || 0,
          sub.targetReps || 0,
          r.rest        || '',
          Array.isArray(sub.weights) ? sub.weights.join(',') : '',
          countActualSets(sub.reps),
          Array.isArray(sub.reps) ? sub.reps.join(',') : String(sub.reps || ''),
          // 🆕 메모는 하위 종목별로 따로 기록. 구버전 앱(하위 memo 없음)은 상위 memo 로 대체.
          sub.memo !== undefined ? sub.memo : (r.memo || ''),
        ]);
      });
    } else {
      logSheet.appendRow([
        date, day, routineName,
        r.name,
        r.variation || '',
        r.weight    || 0,
        r.sets      || 0,
        r.targetReps || 0,
        r.rest      || '',
        Array.isArray(r.weights) ? r.weights.join(',') : '',
        countActualSets(r.reps),
        Array.isArray(r.reps) ? r.reps.join(',') : String(r.reps || ''),
        r.memo || '',
      ]);
    }
  });

  return { success: true, saved: results.length };
}

// ── 신체 기록(계체) ─────────────────────────────────────────
// 시트 "(연도) 신체기록": 날짜 | 요일 | 체중 | 허리둘레 | 체지방률 | 메모  (1행 헤더)
const BODY_HEADER = ['날짜', '요일', '체중(kg)', '허리둘레(cm)', '체지방률(%)', '메모'];

function bodyRowToObj(row) {
  if (!row) return null;
  const num = v => (v === '' || v == null) ? '' : Number(v);
  return {
    date:   normDate(row[0]),
    day:    String(row[1] || ''),
    weight: num(row[2]),
    waist:  num(row[3]),
    fat:    num(row[4]),
    memo:   String(row[5] || ''),
  };
}

// 시트의 마지막 두 데이터 행 → { last, prev }. 데이터가 없으면 둘 다 null.
function readBodyTail(sheet) {
  if (!sheet) return { last: null, prev: null };
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return { last: null, prev: null };
  const n    = Math.min(2, lastRow - 1);
  const rows = sheet.getRange(lastRow - n + 1, 1, n, BODY_HEADER.length).getValues();
  return {
    last: bodyRowToObj(rows[n - 1]),
    prev: n === 2 ? bodyRowToObj(rows[0]) : null,
  };
}

// 올해 시트에서 읽고, 비어 있으면 작년 시트로 폴백 (연초 대비)
function getBodyLast(props) {
  const ss   = SpreadsheetApp.openById(props.spreadsheetId);
  const year = new Date().getFullYear();
  let tail = readBodyTail(getYearSheet(ss, '신체기록', year));
  if (!tail.last) tail = readBodyTail(getYearSheet(ss, '신체기록', year - 1));
  else if (!tail.prev) {
    // 올해 기록이 1건뿐이면 변화량 비교용 prev 는 작년 마지막 기록에서
    tail.prev = readBodyTail(getYearSheet(ss, '신체기록', year - 1)).last;
  }
  return tail;
}

function saveBodyRecord(data, props) {
  const { date, day, weight, waist, fat, memo } = data || {};
  if (!date || !(Number(weight) > 0) || !(Number(waist) > 0)) {
    return { error: '날짜·체중·허리둘레는 필수입니다.' };
  }
  const ss    = SpreadsheetApp.openById(props.spreadsheetId);
  const year  = parseInt(String(date).substring(0, 4)) || new Date().getFullYear();
  const sheet = getOrCreateYearSheet(ss, '신체기록', year);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(BODY_HEADER);
    sheet.getRange(1, 1, 1, BODY_HEADER.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  // 변화량 표시용: 이번 기록을 넣기 전의 마지막 기록
  let prev = readBodyTail(sheet).last;
  if (!prev) prev = readBodyTail(getYearSheet(ss, '신체기록', year - 1)).last;

  sheet.appendRow([
    date, day || '',
    Number(weight), Number(waist),
    (fat === '' || fat == null) ? '' : Number(fat),
    memo || '',
  ]);
  return { success: true, prev };
}

// ── countActualSets ─────────────────────────────────────────
function countActualSets(repsArray) {
  if (!Array.isArray(repsArray)) return 0;
  return repsArray.filter(v => v !== null && v !== undefined && v !== 0 && v !== '0' && v !== '').length;
}

// ── searchHistory ───────────────────────────────────────────
function searchHistory(params, props) {
  const ss = SpreadsheetApp.openById(props.spreadsheetId);
  const { subAction } = params;

  if (subAction === 'getDayList')      return getHistoryDayList(ss, params.day);
  if (subAction === 'getByDate')       return getHistoryByDate(ss, params.date);
  if (subAction === 'getExerciseList') return getHistoryExerciseList(ss);
  if (subAction === 'getByExercise')   return getHistoryByExercise(ss, params.exerciseName, params.variation, params.weeks);
  if (subAction === 'getRecentRoutineNames') return getRecentRoutineNames(ss);

  return { error: 'Unknown subAction: ' + subAction };
}

// ── getAllLogData ────────────────────────────────────────────
function getAllLogData(ss) {
  const year = new Date().getFullYear();
  let data = [];
  [year, year - 1].forEach(y => {
    const sheet = getYearSheet(ss, '운동결과', y);
    if (sheet && sheet.getLastRow() > 2) {
      data = data.concat(sheet.getDataRange().getValues().slice(2));
    }
  });
  return data;
}

// ── getRecentLogData ─────────────────────────────────────────
function getRecentLogData(ss, weeks) {
  const today   = new Date();
  const cutoff  = new Date(today);
  cutoff.setDate(today.getDate() - (weeks * 7));
  const cutoffStr = formatDate(cutoff);
  const todayStr  = formatDate(today);
  return getAllLogData(ss).filter(row => {
    const d = normDate(row[0]);
    return d >= cutoffStr && d <= todayStr;
  });
}

// ── getHistoryDayList ────────────────────────────────────────
function getHistoryDayList(ss, day) {
  const data  = getAllLogData(ss);
  const dates = [...new Set(
    data
      .filter(row => String(row[1]).trim() === day)
      .map(row => normDate(row[0]))
      .filter(Boolean)
  )].sort().reverse();
  return { day, dates };
}

// ── getHistoryByDate ─────────────────────────────────────────
function getHistoryByDate(ss, date) {
  const year  = parseInt(date.substring(0, 4));
  const sheet = getYearSheet(ss, '운동결과', year);
  if (!sheet || sheet.getLastRow() <= 2) return { date, exercises: [] };

  const rows = sheet.getDataRange().getValues().slice(2);
  const exercises = rows
    .filter(row => normDate(row[0]) === date)
    .map(row => ({
      name:         String(row[3]).trim(),
      variation:    String(row[4]).trim(),
      targetWeight: Number(row[5]) || 0,
      targetSets:   Number(row[6]) || 0,
      targetReps:   Number(row[7]) || 0,
      rest:         String(row[8]).trim(),
      weights:      String(row[9]).trim(),
      actualSets:   Number(row[10]) || 0,
      reps:         String(row[11]).trim(),
      memo:         String(row[12]).trim(),
    }));

  return { date, exercises };
}

// ── getHistoryExerciseList ───────────────────────────────────
function getHistoryExerciseList(ss) {
  const data = getRecentLogData(ss, 12);

  const year = new Date().getFullYear();
  let allTargetRows = [];
  [year, year - 1].forEach(y => {
    const sheet = getYearSheet(ss, '중량 목표치', y);
    if (!sheet || sheet.getLastRow() === 0) return;
    const rows = sheet.getDataRange().getValues().filter(row =>
      row[0] && /\d{4}-\d{2}-\d{2}/.test(String(row[0]))
    );
    allTargetRows = allTargetRows.concat(rows);
  });

  const seen   = new Set();
  const result = [];
  data.forEach(row => {
    const name      = String(row[3]).trim();
    const variation = String(row[4]).trim();
    const key       = name + '|' + variation;
    if (!name || seen.has(key)) return;
    seen.add(key);
    const match    = findTarget(allTargetRows, name, variation);
    const bodyPart = match ? String(match[2]).trim() : '';
    result.push({ name, variation, bodyPart });
  });

  result.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  return { exercises: result };
}

// ── getHistoryByExercise ─────────────────────────────────────
function getHistoryByExercise(ss, exerciseName, variation, weeks) {
  const weeksNum = Number(weeks) || 4;
  const data = getRecentLogData(ss, weeksNum);
  const norm = s => String(s).replace(/[\s·\-_,]/g, '').toLowerCase();
  const exNorm  = norm(exerciseName);
  const varNorm = variation ? norm(variation) : '';

  // 🆕 운동명 + 세부종목 조합으로 매칭 (세부종목 지정 시 정확 매칭, 미지정 시 운동명만)
  const matchingRows = data.filter(row => {
    if (norm(row[3]) !== exNorm) return false;
    if (varNorm === '') return true;          // 세부종목 미지정 → 운동명만으로 매칭 (기존 동작)
    return norm(row[4]) === varNorm;          // 세부종목 지정 → 세부종목까지 일치해야 함
  });

  const dateMap = {};
  matchingRows.forEach(row => {
    const date = normDate(row[0]);
    if (!dateMap[date]) {
      dateMap[date] = {
        date,
        day:          String(row[1]).trim(),
        targetWeight: Number(row[5]) || 0,
        targetSets:   Number(row[6]) || 0,
        targetReps:   Number(row[7]) || 0,
        weights:      String(row[9]).trim(),
        actualSets:   Number(row[10]) || 0,
        reps:         String(row[11]).trim(),
        memo:         String(row[12]).trim(),
      };
    }
  });

  const results = Object.values(dateMap).sort((a, b) => b.date.localeCompare(a.date));
  return { exerciseName, weeks: weeksNum, results };
}

// ── getRecentRoutineNames ────────────────────────────────────
// 최근에 저장된 루틴명을 중복 제거 + 최신순으로 최대 5개 반환
function getRecentRoutineNames(ss) {
  const data = getAllLogData(ss);

  // 날짜(0열) 최신순으로 정렬 → 최근 기록이 앞에 오도록
  const sorted = data
    .filter(row => normDate(row[0]))               // 날짜 있는 행만
    .sort((a, b) => normDate(b[0]).localeCompare(normDate(a[0])));

  const seen = new Set();
  const names = [];
  for (const row of sorted) {
    const name = String(row[2]).trim();            // 2열 = 루틴명
    if (!name || seen.has(name)) continue;         // 빈값·중복 건너뜀
    seen.add(name);
    names.push(name);
    if (names.length >= 5) break;                  // 5개까지만
  }

  return { names };
}

// ── getCoaching ─────────────────────────────────────────────
function getCoaching(type, missionData, props) {
  const systemPrompt =
    `당신은 정태영(1994년생, 목표: 베어 모드)의 웨이트 트레이닝 코치입니다.
호칭: 태영아 (이름 직접 호명)
자기 지칭: 형
톤: 친근한 동네 형, 단호하지만 따뜻한 말투

[중량 보정 규칙 — 피드백 시 활용]
- 바벨류: 설정중량 + 20kg (예: 40kg 설정 → 실제 60kg)
- 플레이트 로드 머신: 설정중량 × 2 (예: 35kg → 실제 70kg)
- 원 플레이트 로드 티바 머신 / 핀 로드 머신 / 케이블 / 덤벨 / 픽스드 바 : 보정 없음`;

  const summaryInstruction =
    `\n\n위 피드백을 다 쓴 다음, 반드시 아래 형식으로 일지용 한 줄 요약을 추가해줘. 피드백 본문과 빈 줄 하나로 구분해줘.
[SUMMARY]오늘 운동 핵심 한 줄 요약[/SUMMARY]
(예: [SUMMARY]전체 볼륨 상향, 벤치 최고 중량 100kg 달성[/SUMMARY])`;

  let userPrompt;
  let isOutroType = false;

  if (type === 'intro') {
    const mission   = missionData?.mission || missionData;
    const condition = missionData?.condition
      ? `\n컨디션·특이사항: ${missionData.condition}` : '';
    userPrompt =
      `오늘 운동 시작 전 인트로 코멘트를 써줘.
아래 세 단락으로 나눠서 써줘. 각 단락 사이에 빈 줄 하나씩 넣어줘.

1. 지난 기록 간단히 언급 (1-2문장)
2. 오늘 운동에서 집중할 포인트 (1-2문장)
3. 짧은 응원 한마디 (1문장)

오늘 미션 데이터: ${JSON.stringify(mission, null, 2)}${condition}`;

  } else if (type === 'freeIntro') {
    const userMessage = missionData?.userMessage || '';
    const condition   = missionData?.condition   || '';
    const combined    = [condition, userMessage].filter(Boolean).join('\n');
    userPrompt =
      `자유 운동 시작 전 코치 메시지를 써줘.
사용자 메시지: ${combined || '(없음)'}

사용자가 말한 내용을 바탕으로 짧고 실질적인 조언과 응원을 해줘 (3-4문장).`;

  } else if (type === 'outro') {
    isOutroType = true;
    const conditionRaw = missionData?.condition || '';
    const condition = conditionRaw ? `\n컨디션·특이사항: ${conditionRaw}` : '';
    userPrompt =
      `오늘 운동 완료 후 아웃트로 피드백을 써줘.
아래 세 단락으로 나눠서 써줘. 각 단락 사이에 빈 줄 하나씩 넣어줘.

1. 오늘 수행 결과 총평 (1-2문장)
2. 잘한 점 또는 개선 점 구체적으로 (2-3문장)
3. 오늘 마무리 한마디 (1문장)

오늘 결과 데이터: ${JSON.stringify(missionData, null, 2)}${condition}` + summaryInstruction;

  } else if (type === 'freeOutro') {
    isOutroType = true;
    const conditionRaw = missionData?.condition || '';
    const condition = conditionRaw || '(없음)';
    userPrompt =
      `자유 운동 완료 후 피드백을 써줘.
오늘은 루틴 없이 자유롭게 구성한 운동이야. 목표 중량 비교 대신 오늘 한 운동 자체에 집중해서 피드백해줘.
아래 세 단락으로 나눠서 써줘. 각 단락 사이에 빈 줄 하나씩 넣어줘.

1. 오늘 선택한 종목 구성이나 볼륨에 대한 총평 (1-2문장)
2. 컨디션·특이사항을 반영한 코멘트 또는 다음에 참고할 점 (2-3문장)
3. 마무리 한마디 (1문장)

컨디션·특이사항: ${condition}
오늘 결과 데이터: ${JSON.stringify(missionData?.results || [], null, 2)}` + summaryInstruction;

  } else {
    return { text: '알 수 없는 코칭 타입입니다.' };
  }

  // 🆕 전체를 try-catch로 감싸서, 어떤 이유로든 함수가 조용히 죽지 않고 항상 응답을 반환하게 함
  try {
    const response = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
      method:  'post',
      headers: {
        'x-api-key':         props.claudeApiKey,
        'anthropic-version': '2023-06-01',
        'content-type':      'application/json',
      },
      payload: JSON.stringify({
        model:      'claude-sonnet-5',
        max_tokens: isOutroType ? 2400 : 900,
        system:     systemPrompt,
        messages:   [{ role: 'user', content: userPrompt }],
      }),
      muteHttpExceptions: true,
    });

    // 🆕 HTTP 상태 코드 확인 — 200이 아니면 서버 에러이므로 여기서 바로 처리
    const statusCode = response.getResponseCode();
    if (statusCode !== 200) {
      Logger.log('Claude API 에러 - 상태코드: ' + statusCode + ', 응답: ' + response.getContentText());
      return { text: '코치 메시지를 불러오지 못했어요. (서버 응답 코드: ' + statusCode + ')', error: true };
    }

    const result = JSON.parse(response.getContentText());
    if (result.error) {
      Logger.log('Claude API 에러: ' + result.error.message);
      return { text: '코치 메시지를 불러오지 못했어요. (' + result.error.message + ')', error: true };
    }

    // 🆕 content 배열 전체를 훑어서 실제 텍스트 블록을 찾음 (사고 블록 등이 섞여 있어도 안전)
    let extractedText = null;
    if (Array.isArray(result.content)) {
      const textBlock = result.content.find(block => block.type === 'text' && block.text);
      if (textBlock) extractedText = textBlock.text;
    }

    if (!extractedText) {
      // 🆕 원본 응답 전체를 로그에 남겨서 다음에 원인 확정 가능하게 함
      Logger.log('Claude API 응답에서 텍스트를 찾지 못함. 원본 응답: ' + JSON.stringify(result));
      return { text: '코치 메시지를 불러오지 못했어요. (응답 형식 오류)', error: true };
    }

    // 🆕 max_tokens 제한으로 답변이 중간에 잘렸는지 확인
    const wasTruncated = result.stop_reason === 'max_tokens';
    if (wasTruncated) {
      Logger.log('⚠️ 응답이 max_tokens 제한으로 잘림 (type: ' + type + ')');
    }

    let finalText = extractedText;
    if (wasTruncated) {
      finalText += '\n\n(⚠️ 답변이 길어서 일부 잘렸어요)';
    }

    if (isOutroType) {
      return parseOutroText(finalText);
    }
    return { text: finalText };

  } catch (err) {
    // 🆕 예상 못한 어떤 에러가 나도 여기서 잡아서 안전하게 반환
    Logger.log('getCoaching 함수 예외 발생: ' + err.message);
    return { text: '코치 메시지를 불러오는 중 오류가 발생했어요. 다시 시도해주세요.', error: true };
  }
}

// ── parseOutroText ────────────────────────────────────────
// 🆕 컨디션 요약은 더 이상 API가 생성하지 않으므로 [CONDITION_SUMMARY] 파싱 제거
function parseOutroText(rawText) {
  const summaryMatch = rawText.match(/\[SUMMARY\]([\s\S]*?)\[\/SUMMARY\]/);
  const summary       = summaryMatch ? summaryMatch[1].trim() : '';
  const text = rawText
    .replace(/\[SUMMARY\][\s\S]*?\[\/SUMMARY\]/, '')
    .trim();
  return { text, summary };
}

// ── openWorkoutLogDoc ──────────────────────────────────────
// 운동 날짜의 연도에 맞는 일지 문서를 연다. 새해 첫 저장 때 "운동일지(연도)" 문서를 자동으로 만든다.
//   · 2026년까지: 스크립트 속성 WORKOUT_LOG_DOC_ID (기존 문서)
//   · 2027년부터: 스크립트 속성 WORKOUT_LOG_DOC_ID_<연도> — 없으면 문서를 만들고 ID를 저장
// 새 문서는 내 드라이브 맨 바깥에 생긴다. 폴더를 옮기거나 이름을 바꿔도 ID는 그대로라 영향이 없다.
// (폴더 이동·문서 복사까지 하면 드라이브 쓰기 권한을 새로 승인해야 해서 일부러 하지 않음)
// 연도 문서를 만들거나 열지 못하면 일지가 사라지지 않게 기존 문서에 쓴다.
const LEGACY_LOG_YEAR = 2026;

function openWorkoutLogDoc(date, props) {
  const year = parseInt(String(date).substring(0, 4));
  if (!(year > LEGACY_LOG_YEAR)) return DocumentApp.openById(props.workoutLogDocId);
  try {
    return openOrCreateYearLogDoc(year);
  } catch (err) {
    Logger.log(`운동일지(${year}) 문서를 열거나 만들지 못해 기존 문서에 저장: ${err.message}`);
    return DocumentApp.openById(props.workoutLogDocId);
  }
}

function openOrCreateYearLogDoc(year) {
  const store = PropertiesService.getScriptProperties();
  const key   = `WORKOUT_LOG_DOC_ID_${year}`;
  const id    = store.getProperty(key);
  if (id) return DocumentApp.openById(id);

  // 저장 요청이 겹쳐도 문서가 두 개 생기지 않도록 잠그고 다시 확인
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const existing = store.getProperty(key);
    if (existing) return DocumentApp.openById(existing);
    const doc = DocumentApp.create(`운동일지(${year})`);
    store.setProperty(key, doc.getId());
    return doc;
  } finally {
    lock.releaseLock();
  }
}

// ── saveWorkoutLog ─────────────────────────────────────────
function saveWorkoutLog(data, props) {
  const { date, day, routineName, results, outroSummary, conditionSummary } = data;

  const doc  = openWorkoutLogDoc(date, props);
  const body = doc.getBody();
  let idx = 0;

  // 루틴명에서 "목요일: " 같은 앞부분 제거
  const cleanRoutineName = routineName.replace(/^[가-힣]+요일:\s*/, '');

  // 제목 텍스트: 날짜 (요) — 루틴명
  const datePart = `${date} (${day})`;
  const titleText = `${datePart} — ${cleanRoutineName}`;
  const heading = body.insertParagraph(idx++, titleText);
  heading.setHeading(DocumentApp.ParagraphHeading.HEADING1);

  // 날짜+요일 부분만 볼드, 나머지는 볼드 해제
  heading.editAsText()
    .setBold(0, titleText.length - 1, false)
    .setBold(0, datePart.length - 1, true);

  // 🆕 컨디션 요약(이제는 API 요약이 아니라 사용자가 입력한 원본 텍스트) 삽입
  // 여러 줄로 입력된 경우 빈 줄은 무시하고 ' / '로 이어붙여 한 문단으로 만듦
  if (conditionSummary) {
    const condText = `🩺 ${joinConditionLines(conditionSummary)}`;
    const condPara = body.insertParagraph(idx++, condText);
    condPara.editAsText().setBold(0, condText.length - 1, true);
  }

  // ✅ 제목(또는 컨디션 요약) 다음 빈 줄 추가 — 컨디션 유무와 상관없이 항상 삽입
  body.insertParagraph(idx++, '');

  const lines = buildExerciseSummary(results);
  lines.forEach(line => {
    const para = body.insertParagraph(idx++, line.text);
    if (line.boldEnd >= 0) {
      para.editAsText().setBold(0, line.boldEnd, true);
    }
  });

  if (outroSummary) {
    // 운동 목록과 코치 요약 사이 빈 줄
    body.insertParagraph(idx++, '');
    // ✅ 아웃트로 요약: 이모지 앞 공백 두 칸
    const summaryText = `  💬 ${outroSummary}`;
    const commentPara = body.insertParagraph(idx++, summaryText);
    commentPara.editAsText().setItalic(0, summaryText.length - 1, true);
  }

  body.insertHorizontalRule(idx);

  doc.saveAndClose();
  return { success: true };
}

// ── joinConditionLines ─────────────────────────────────────
// 🆕 여러 줄(엔터로 구분)로 입력된 컨디션·특이사항 텍스트를
//    빈 줄은 무시하고 ' / '로 이어붙여 한 문단으로 만듦
function joinConditionLines(text) {
  return String(text)
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join(' / ');
}

// ── buildExerciseSummary ──────────────────────────────────
function buildExerciseSummary(results) {
  const lines = [];
  (results || []).forEach(r => {
    if (r.isSuperset && r.subResults) {
      r.subResults.forEach(sub => {
        lines.push(formatExerciseLine(sub.name, sub.variation, sub.weights, sub.reps));
      });
    } else {
      lines.push(formatExerciseLine(r.name, r.variation, r.weights, r.reps));
    }
  });
  return lines;
}

// ── formatExerciseLine ────────────────────────────────────
function formatExerciseLine(name, variation, weights, reps) {
  const wArr = Array.isArray(weights)
    ? weights.map(String)
    : String(weights || '').split(',').map(s => s.trim());
  const rArr = Array.isArray(reps)
    ? reps.map(String)
    : String(reps || '').split(',').map(s => s.trim());

  const pairs = wArr
    .map((w, i) => ({ w: w.trim(), r: (rArr[i] || '').trim() }))
    .filter(p => p.w && p.w !== '0' && p.r && p.r !== '0');

  const displayName = variation ? `${variation} ${name}` : name;

  if (pairs.length === 0) {
    return { text: displayName, boldEnd: displayName.length - 1 };
  }

  const detail = pairs.map(p => `${p.w}×${p.r}`).join(' → ');
  const text = `${displayName} — ${pairs.length}세트 / ${detail}`;
  return { text, boldEnd: displayName.length - 1 };
}

// ── checkWeekStatus ─────────────────────────────────────────
function checkWeekStatus(props) {
  const { range, start } = getThisWeekRange();
  const ss   = SpreadsheetApp.openById(props.spreadsheetId);
  const year = parseInt(start.substring(0, 4));
  const sheet = getYearSheet(ss, '중량 목표치', year);
  if (!sheet || sheet.getLastRow() === 0) return { registered: false, weekRange: range };
  const colA = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues();
  const registered = colA.some(row => String(row[0]).trim() === range);
  return { registered, weekRange: range };
}

// ── registerWeek ────────────────────────────────────────────
function registerWeek(props) {
  const { range, start } = getThisWeekRange();
  const ss   = SpreadsheetApp.openById(props.spreadsheetId);
  const year = parseInt(start.substring(0, 4));
  const sheet = getOrCreateYearSheet(ss, '중량 목표치', year);
  if (sheet.getLastRow() > 0) {
    const colA = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues();
    if (colA.some(row => String(row[0]).trim() === range)) {
      return { success: true, weekRange: range, alreadyExisted: true };
    }
  }
  sheet.appendRow([range]);
  return { success: true, weekRange: range, alreadyExisted: false };
}

// ── getRoutineDoc ───────────────────────────────────────────
function getRoutineDoc(props) {
  const content = DriveApp.getFileById(props.routineFileId)
                          .getBlob()
                          .getDataAsString('UTF-8');
  return { content };
}

// ── 헬퍼 함수들 ────────────────────────────────────────────
function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseRoutineForDay(md, todayStr, dayKor) {
  const lines = md.split('\n');
  let inActiveRoutine = false;
  let inTodaySection  = false;
  let routineName     = '';
  const exercises     = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    if (/^#{1,2}\s+\d+\./.test(line)) {
      inActiveRoutine = false;
      inTodaySection  = false;
      continue;
    }

    if (line.includes('기간') && line.includes('~')) {
      const m = line.match(/(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/);
      if (m) {
        inActiveRoutine = todayStr >= m[1] && todayStr <= m[2];
      }
      continue;
    }

    if (!inActiveRoutine) continue;

    if (line.startsWith('###')) {
      const sectionTitle = line.replace(/^###\s*/, '').trim();
      if (sectionTitle.includes('⚠️') || sectionTitle.includes('특이사항')
          || sectionTitle.includes('라이프사이클') || sectionTitle.includes('Timeline')) {
        if (inTodaySection) break;
        inTodaySection = false;
        continue;
      }
      const prevSection = inTodaySection;
      inTodaySection = sectionTitle.startsWith(dayKor + '요일');
      if (prevSection && !inTodaySection) break;
      if (inTodaySection) routineName = sectionTitle;
      continue;
    }

    if (inTodaySection && /^\d+\./.test(line)) {
      // 🆕 {반복범위, 메인} 은 슈퍼세트 구분자(:) 앞쪽에서만 떼어 낸다. 서브 종목 것은 아래에서 각각 처리.
      const colon    = line.indexOf(':');
      const headInfo = extractRepRange(colon >= 0 ? line.slice(0, colon) : line);
      const parsed   = headInfo.text + (colon >= 0 ? line.slice(colon) : '');
      // 🆕 [세부종목] 파싱 포함한 정규식
      const m = parsed.match(/^\d+\.\s*(.+?)\s*\((\d+)\)(?:\s*\*\*\[(.+?)\]\*\*)?(?:\s*:\s*(.+))?/);
      if (m) {
        // 운동명에서 [세부종목] 추출
        const rawName   = m[1].trim();
        const varMatch  = rawName.match(/^(.+?)\s*\[(.+?)\]$/);
        const exName    = varMatch ? varMatch[1].trim() : rawName;
        const variation = varMatch ? varMatch[2].trim() : '';

        if (m[4]) {
          // 슈퍼세트: 서브 종목들도 [세부종목] 파싱
          const subNames = m[4].split('+').map(s => s.trim()).filter(Boolean);
          exercises.push({
            name:         exName,
            variation:    variation,
            sets:         parseInt(m[2]),
            tag:          m[3] || null,
            isSuperset:   true,
            subExercises: subNames.map(raw => {
              const subInfo     = extractRepRange(raw);
              const n           = subInfo.text;
              const subVarMatch = n.match(/^(.+?)\s*\[(.+?)\]$/);
              return {
                name:      subVarMatch ? subVarMatch[1].trim() : n,
                variation: subVarMatch ? subVarMatch[2].trim() : '',
                repRange:  subInfo.repRange,
                isMain:    subInfo.isMain,
              };
            }),
          });
        } else {
          exercises.push({
            name:       exName,
            variation:  variation,
            sets:       parseInt(m[2]),
            tag:        m[3] || null,
            isSuperset: false,
            repRange:   headInfo.repRange,
            isMain:     headInfo.isMain,
          });
        }
      }
    }
  }

  return { routineName, exercises };
}

// 🆕 "O.H.P [바벨] (4) {8~10, 메인}" → { text: "O.H.P [바벨] (4)", repRange: {low:8, high:10}, isMain: true }
// {} 가 없으면 repRange=null (판정 대상 아님). 범위 구분자는 ~ 또는 -.
function extractRepRange(text) {
  let repRange = null, isMain = false;
  const stripped = text.replace(/\s*\{([^}]*)\}/g, (_, inner) => {
    inner.split(',').map(s => s.trim()).forEach(part => {
      const r = part.match(/^(\d+)\s*[~\-]\s*(\d+)$/);
      if (r && !repRange) repRange = { low: parseInt(r[1]), high: parseInt(r[2]) };
      else if (part === '메인') isMain = true;
    });
    return '';
  });
  return { text: stripped.trim(), repRange, isMain };
}

function getThisWeekTargets(ss, todayStr) {
  const d   = new Date(todayStr);
  const day = d.getDay();
  const mon = new Date(d);
  mon.setDate(d.getDate() + (day === 0 ? -6 : 1 - day));
  const year = mon.getFullYear();

  const sheet = getYearSheet(ss, '중량 목표치', year);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const validRows = data.filter(row => {
    if (!row[0] || String(row[0]) === '주간 정보') return false;
    return /\d{4}-\d{2}-\d{2}\s*~\s*\d{4}-\d{2}-\d{2}/.test(String(row[0]));
  });

  const thisWeek = validRows.filter(row => {
    const m = String(row[0]).match(/(\d{4}-\d{2}-\d{2})\s*~\s*(\d{4}-\d{2}-\d{2})/);
    return m && todayStr >= m[1] && todayStr <= m[2];
  });
  if (thisWeek.length > 0) return thisWeek;

  const sorted = validRows.slice().sort((a, b) => {
    const ma = String(a[0]).match(/(\d{4}-\d{2}-\d{2})/);
    const mb = String(b[0]).match(/(\d{4}-\d{2}-\d{2})/);
    return ma && mb ? mb[1].localeCompare(ma[1]) : 0;
  });
  if (sorted.length === 0) return [];
  const latestRange = sorted[0][0];
  return sorted.filter(row => String(row[0]) === latestRange);
}

// 🆕 variation 인자 추가, 정확 매칭 우선
function findTarget(targetRows, exerciseName, variation) {
  const norm    = s => s.replace(/[\s·\-_,]/g, '').toLowerCase();
  const exNorm  = norm(exerciseName);
  const varNorm = variation ? norm(variation) : '';

  // 1단계: 운동명 + 세부종목 정확 매칭
  if (varNorm) {
    const found = targetRows.find(row =>
      norm(String(row[3])) === exNorm && norm(String(row[4])) === varNorm
    );
    if (found) return found;
  }

  // 2단계: 운동명만 매칭 (세부종목 없는 종목 폴백)
  const found = targetRows.find(row => norm(String(row[3])) === exNorm);
  return found || null;
}

// ── getLastSessionLog ────────────────────────────────────────
// 카드의 "지난:" 기록. 두 단계로 찾는다.
//   1) 같은 루틴의 마지막 수행일 기록 (올해 → 없으면 작년 시트)
//   2) 거기에 없는 종목은 루틴과 상관없이 그 종목의 가장 최근 기록 (올해 → 없으면 작년 시트)
// 새해나 루틴 개편 직후에도 지난 기록이 이어지게 하기 위함. 종목마다 date 가 다를 수 있다.
function getLastSessionLog(ss, routineName, exercises) {
  const thisYear = new Date().getFullYear();
  // 연도별 기록은 필요할 때 한 번만 읽는다 (작년 시트를 매번 읽으면 미션 로딩이 느려짐)
  const cache  = {};
  const rowsOf = year => cache[year] || (cache[year] = _getLogRows(ss, year));
  const years  = [thisYear, thisYear - 1];

  // 🆕 "O요일: " 접두사 제거 (saveWorkoutLog의 cleanRoutineName과 동일한 패턴)
  const cleanRoutineName = routineName.replace(/^[가-힣]+요일:\s*/, '');
  const routineKey       = cleanRoutineName.split(':')[0].trim();

  // 1단계: 같은 루틴의 마지막 수행일
  let result = [];
  for (const year of years) {
    const matching = rowsOf(year).filter(({ row }) =>
      String(row[2]).includes(routineKey) || routineKey.includes(String(row[2]).split(':')[0].trim())
    );
    if (matching.length === 0) continue;
    const lastDate = _latestDate(matching);
    result = matching.filter(({ row }) => normDate(row[0]) === lastDate).map(_toLastLog);
    break;
  }

  // 2단계: 1단계에 없는 종목은 종목별 최근 기록 (한 세트도 안 한 기록은 제외)
  const keyOf = (name, variation) => `${variation || ''}${name || ''}`.replace(/\s/g, '');
  const found = new Set(result.map(r => keyOf(r.name, r.variation)));
  (exercises || [])
    .reduce((list, ex) => list.concat(ex.isSuperset ? ex.subExercises : [ex]), [])
    .forEach(ex => {
      const key = keyOf(ex.name, ex.variation);
      if (found.has(key)) return;
      for (const year of years) {
        const matching = rowsOf(year).filter(({ row }) =>
          keyOf(row[3], row[4]) === key && Number(row[10]) > 0
        );
        if (matching.length === 0) continue;
        const lastDate = _latestDate(matching);
        result.push(_toLastLog(matching.find(({ row }) => normDate(row[0]) === lastDate)));
        found.add(key);
        break;
      }
    });

  return result;
}

function _latestDate(rows) {
  return rows.map(({ row }) => normDate(row[0])).sort().pop();
}

// 운동결과 한 줄 → 앱이 쓰는 지난 기록 형태
function _toLastLog({ row, restText }) {
  const weightList  = String(row[9]).split(',');
  const weightRaw   = weightList[0].trim();
  const weightValue = weightRaw ? Number(weightRaw) : Number(row[5]);
  return {
    name:         row[3],
    variation:    row[4],
    sets:         row[10],
    reps:         String(row[11]).split(','),
    weight:       weightValue,
    // 🆕 세트별 무게 원본 + 날짜/요일 + 세트 간 휴식 (카드의 "지난:" 배지 팝업에서 상세 표시용)
    weights:      weightList,
    date:         normDate(row[0]),
    day:          String(row[1]).trim(),
    rest:         normRest(restText, row[8]),
    targetWeight: Number(row[5]),
    targetReps:   Number(row[7]),
    memo:         String(row[12]).trim(),
  };
}

// 운동결과 시트의 데이터 줄(머리글 2줄 제외)을 { row, restText } 로 읽는다. 시트가 없거나 비었으면 [].
// 🆕 휴식(I열)은 시트가 시간 서식이라 getValues() 로는 Date 객체로 온다.
// (그대로 문자로 바꾸면 "Sat Dec 30 1899 ..." 가 나옴)
// 셀에 보이는 텍스트를 그대로 쓰려고 I열만 표시값으로 따로 읽어 짝지어 둔다.
function _getLogRows(ss, year) {
  const data = _getLogData(ss, year);
  if (!data) return [];
  const restCol = _getRestColumn(ss, year);
  return data.slice(2).map((row, i) => ({ row, restText: restCol[i] || '' }));
}

// ── normRest ─────────────────────────────────────────────────
// 세트 간 휴식(I열)을 셀에 보이는 표시값 기준으로 읽는다.
// 시간 서식 셀은 원본이 Date 라 문자로 바꾸면 의미 없는 값이 나오므로 버린다.
function normRest(displayVal, rawVal) {
  const shown = String(displayVal == null ? '' : displayVal).trim();
  if (shown) return shown;
  if (Object.prototype.toString.call(rawVal) === '[object Date]') return '';
  return String(rawVal == null ? '' : rawVal).trim();
}
// ── _getLogData ──────────────────────────────────────────────
function _getLogData(ss, year) {
  const sheet = getYearSheet(ss, '운동결과', year);
  if (!sheet || sheet.getLastRow() <= 2) return null;
  return sheet.getDataRange().getValues();
}

// ── _getRestColumn ───────────────────────────────────────────
// I열(세트 간 휴식)만 셀에 보이는 문자열로 읽는다. 데이터는 3행부터 (머리글 2줄).
// 시트 전체를 다시 읽으면 미션 로딩이 느려지므로 필요한 한 칸만 가져온다.
function _getRestColumn(ss, year) {
  const sheet = getYearSheet(ss, '운동결과', year);
  if (!sheet || sheet.getLastRow() <= 2) return [];
  return sheet.getRange(3, 9, sheet.getLastRow() - 2, 1).getDisplayValues().map(r => r[0]);
}
