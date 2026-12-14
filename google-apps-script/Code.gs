/**
 * 탐구온 시제품용 Google Apps Script 연결 예시
 * 1) Google Sheet에서 확장 프로그램 > Apps Script를 열고 이 파일 내용을 붙여 넣습니다.
 * 2) 프로젝트 설정 > 스크립트 속성에 GEMINI_API_KEY를 추가합니다.
 * 3) 웹 앱으로 배포합니다. API 키는 웹 앱 코드/HTML에 넣지 않습니다.
 * 이 예시는 교실 시제품입니다. 공개 웹 앱으로 민감한 학생 자료를 운영하기 전
 * 로그인, 요청 인증, 보존·삭제 정책과 학교 개인정보 기준을 추가해야 합니다.
 */

const CONFIG_ = {
  build: '2026-08-qr-v3',
  modelProperty: 'GEMINI_MODEL',
  keyProperty: 'GEMINI_API_KEY',
  responseSheet: '응답 백업',
  snapshotSheet: '과제 백업',
  publishedTaskSheet: '과제 게시',
  liveResponseSheet: '학생 응답'
};

function doGet(e) {
  const nonce = e && e.parameter && e.parameter.nonce;
  if (nonce) return answerToParent_({ ok: true, message: '탐구온 응답 서버 v2 응답 확인' }, nonce);
  return HtmlService.createHtmlOutput(
    '<!doctype html><html><meta charset="utf-8"><title>탐구온 연결 확인</title>' +
    '<body style="font:16px sans-serif;max-width:620px;margin:48px auto;padding:0 20px;color:#203844">' +
    '<h2>탐구온 Apps Script 서버 v2</h2>' +
    '<p>이 화면이 보이면 이 웹 앱 주소에 배포된 스크립트가 열립니다.</p>' +
    '<p>학생 QR 요청은 POST 방식으로 처리됩니다. 앱의 “Apps Script 연결 확인” 버튼으로 응답까지 점검해 주세요.</p>' +
    '<p>이 주소는 비밀 키가 아닙니다. GEMINI_API_KEY는 스크립트 속성에만 보관하세요.</p>' +
    '</body></html>'
  ).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function doPost(e) {
  let request = {};
  try {
    request = JSON.parse((e && e.parameter && e.parameter.payload) || '{}');
    let result;
    switch (request.action) {
      case 'health':
        result = {
          message: 'Google Apps Script QR·응답 서버에 연결되었습니다.',
          build: CONFIG_.build,
          capabilities: ['saveTaskDraft', 'listSavedTasks', 'loadSavedTask', 'publishTask', 'getTaskState', 'setTaskState', 'lookupTask', 'verifyStudent', 'submitResponse', 'getTaskResponses', 'saveGrade']
        };
        break;
      case 'testAi':
        result = testGemini_();
        break;
      case 'aiGrade':
        result = gradeWithGemini_(request.data);
        break;
      case 'generateNote':
        result = noteWithGemini_(request.data, request.guideline || '');
        break;
      case 'saveWorkspace':
        result = saveWorkspace_(request.workspace);
        break;
      case 'saveTaskDraft':
        result = saveTaskDraft_(request.task);
        break;
      case 'listSavedTasks':
        result = listSavedTasks_(request.recoveryCode);
        break;
      case 'loadSavedTask':
        result = loadSavedTask_(request.taskId, request.recoveryCode);
        break;
      case 'publishTask':
        result = publishTask_(request.task);
        break;
      case 'getTaskState':
        result = getTaskState_(request.taskId);
        break;
      case 'setTaskState':
        result = setTaskState_(request.taskId, request.adminToken, request.command);
        break;
      case 'lookupTask':
        result = lookupTask_(request.taskId);
        break;
      case 'verifyStudent':
        result = verifyStudent_(request.taskId, request.code);
        break;
      case 'submitResponse':
        result = submitResponse_(request.taskId, request.sessionToken, request.response);
        break;
      case 'getTaskResponses':
        result = getTaskResponses_(request.taskId, request.adminToken);
        break;
      case 'saveGrade':
        result = saveGrade_(request.taskId, request.adminToken, request.studentName, request.grade);
        break;
      default:
        throw new Error(`지원하지 않는 요청입니다${request.action ? `: ${String(request.action).slice(0, 40)}` : ''}. 최신 Code.gs를 붙여 넣고 웹 앱 새 버전으로 배포해 주세요.`);
    }
    return answerToParent_({ ok: true, result: result }, request.nonce);
  } catch (error) {
    return answerToParent_({ ok: false, error: safeError_(error) }, request.nonce);
  }
}

function gradeWithGemini_(data) {
  validateAiInput_(data);
  const system = [
    '너는 교사의 수행평가 채점을 보조한다.',
    '학생 답변을 각 문항의 서술형 수준 기준과 비교하고, 기준에 맞는 점수를 제안한다.',
    '답변에 있는 단어만 세지 말고 의미와 근거를 비교한다.',
    '기준에 없는 내용을 지어내지 않는다. 점수는 각 문항의 정의된 배점 중 하나만 선택한다.',
    '학생의 신원이나 개인정보를 추론하지 않는다. 최종 결정은 교사가 하므로 간결하고 근거를 적는다.',
    '학생의 AI 사용 자기기록, 화면 비활성 시간, 복사·붙여넣기 시도 기록은 점수의 가감이나 사용 판정 근거로 삼지 않는다. 오직 문항 답변과 채점 기준으로 채점한다.',
    '반드시 요청된 JSON 형식으로만 답한다.'
  ].join('\n');
  const schema = {
    grades: [{ item: '문항 1', score: 0, level: '기준 수준명', reason: '답변에서 확인한 근거와 기준 비교' }],
    totalScore: 0,
    feedback: '교사가 검토할 요약 피드백'
  };
  const responseSchema = {
    type: 'object',
    properties: {
      grades: { type: 'array', items: { type: 'object', properties: {
        item: { type: 'string' }, score: { type: 'integer' }, level: { type: 'string' }, reason: { type: 'string' }
      }, required: ['item', 'score', 'level', 'reason'] } },
      totalScore: { type: 'integer' },
      feedback: { type: 'string' }
    },
    required: ['grades', 'totalScore', 'feedback']
  };
  const prompt = `${system}\n\n응답 예시: ${JSON.stringify(schema)}\n각 문항의 기준 설명과 답변의 의미를 비교하고, 지정 배점 중 가장 알맞은 점수와 그 이유를 제안한다.\n\n문항·채점 기준·가명 답변:\n${JSON.stringify(data)}`;
  const result = callGemini_(prompt, responseSchema);
  if (!Array.isArray(result.grades) || !Number.isFinite(Number(result.totalScore))) {
    throw new Error('AI 응답을 채점 결과로 읽지 못했습니다. 다시 시도해 주세요.');
  }
  const normalized = data.criteria.map((criterion, index) => {
    const item = `문항 ${index + 1}`;
    const proposed = result.grades.find(grade => grade.item === item) || result.grades[index] || {};
    const levels = criterion.levels || [];
    const selected = levels.find(level => Number(level.score) === Number(proposed.score));
    const safest = selected || levels.reduce((best, level) => {
      if (!best) return level;
      return Math.abs(Number(level.score) - Number(proposed.score)) < Math.abs(Number(best.score) - Number(proposed.score)) ? level : best;
    }, null);
    return {
      item: item,
      score: safest ? Number(safest.score) : 0,
      level: safest ? String(safest.level || '') : '기준 확인 필요',
      reason: String(proposed.reason || '이유가 생성되지 않았습니다. 답변과 기준을 직접 비교해 주세요.').slice(0, 700)
    };
  });
  return {
    grades: normalized,
    totalScore: normalized.reduce((sum, grade) => sum + grade.score, 0),
    feedback: String(result.feedback || '').slice(0, 1500)
  };
}

function testGemini_() {
  const properties = PropertiesService.getScriptProperties();
  const model = properties.getProperty(CONFIG_.modelProperty) || 'gemini-3.5-flash-lite';
  const result = callGemini_('Gemini 연결 상태를 JSON으로 반환한다.', {
    type: 'object', properties: { ready: { type: 'boolean' }, message: { type: 'string' } }, required: ['ready', 'message']
  });
  if (!result.ready) throw new Error('Gemini 응답을 확인하지 못했습니다.');
  return { model: model, message: result.message || 'Gemini API 연결을 확인했습니다.' };
}

function noteWithGemini_(data, guideline) {
  validateAiInput_(data);
  const system = [
    '너는 교사의 세부능력 및 특기사항 초안 작성을 보조한다.',
    '가명 처리된 문항, 서술형 채점 기준, 학생 답변만 활용한다.',
    '답변에 없는 활동·태도·성과를 만들지 않는다. 이름, 학교, 학급 등 신원을 추측하거나 쓰지 않는다.',
    '학생의 AI 사용 자기기록, 화면 비활성 시간, 복사·붙여넣기 시도는 사실 확인이나 성취 판단 근거로 쓰지 않는다. 답변에서 관찰 가능한 탐구 내용만 반영한다.',
    '관찰 가능한 탐구 행동과 답변 근거를 중심으로 간결하고 사실적으로 쓴다.',
    '아래 교사 가이드를 우선 따른다. 가이드가 없는 항목은 추측하지 않는다.',
    'JSON 형식 {"note":"초안"}만 반환한다.'
  ].join('\n');
  const prompt = `${system}\n\n교사 작성 가이드:\n${String(guideline).slice(0, 5000)}\n\n학생 자료:\n${JSON.stringify(data)}`;
  const result = callGemini_(prompt, {
    type: 'object', properties: { note: { type: 'string' } }, required: ['note']
  });
  if (typeof result.note !== 'string' || !result.note.trim()) {
    throw new Error('AI 응답에서 초안 문안을 읽지 못했습니다.');
  }
  return { note: result.note.trim() };
}

function callGemini_(prompt, responseSchema) {
  const properties = PropertiesService.getScriptProperties();
  const apiKey = properties.getProperty(CONFIG_.keyProperty);
  if (!apiKey) throw new Error('Apps Script 프로젝트 설정의 Script Properties에 GEMINI_API_KEY를 먼저 설정해 주세요.');
  const model = properties.getProperty(CONFIG_.modelProperty) || 'gemini-3.5-flash-lite';
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-goog-api-key': apiKey,
      'Api-Revision': '2026-05-20'
    },
    payload: JSON.stringify({
      model: model,
      input: prompt,
      response_format: { type: 'text', mime_type: 'application/json', schema: responseSchema },
      generation_config: { temperature: 0.1 },
      store: false
    }),
    muteHttpExceptions: true
  });
  const status = response.getResponseCode();
  const body = JSON.parse(response.getContentText() || '{}');
  if (status < 200 || status >= 300) {
    const detail = body.error && body.error.message ? body.error.message : `HTTP ${status}`;
    if (/no longer available|not available to new users|model.*unavailable/i.test(detail)) {
      throw new Error(`설정된 모델(${model})을 사용할 수 없습니다. Apps Script의 스크립트 속성에서 GEMINI_MODEL을 gemini-3.5-flash-lite로 바꾸거나, GEMINI_MODEL 속성을 삭제한 뒤 새 버전을 배포해 주세요.`);
    }
    throw new Error(`Gemini 요청 실패: ${detail}`);
  }
  const outputParts = (body.steps || [])
    .filter(step => step.type === 'model_output')
    .flatMap(step => step.content || [])
    .filter(part => part.type === 'text')
    .map(part => part.text || '');
  const output = body.output_text || outputParts.join('');
  if (!output) throw new Error('Gemini에서 결과 문안을 받지 못했습니다.');
  try { return JSON.parse(output.replace(/^```(?:json)?\s*|\s*```$/g, '')); }
  catch (_) { throw new Error('Gemini 응답이 JSON 형식이 아닙니다. 다시 시도해 주세요.'); }
}

function saveWorkspace_(workspace) {
  if (!workspace || !workspace.class || !workspace.assignment) {
    throw new Error('저장할 반과 과제 정보가 없습니다.');
  }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('이 Apps Script를 대상 Google Sheet에 연결해 주세요.');
  const sheet = getOrCreateSheet_(ss, CONFIG_.snapshotSheet, ['저장 시각', '학급', '반 ID', '과제 JSON']);
  const row = [new Date(), workspace.class.name || '', workspace.class.id || '', JSON.stringify(workspace)];
  sheet.appendRow(row);
  const responseSheet = getOrCreateSheet_(ss, CONFIG_.responseSheet, ['저장 시각', '학급', '학생 이름', '과제', '응답 JSON']);
  (workspace.responses || []).forEach(response => {
    responseSheet.appendRow([new Date(), workspace.class.name || '', response.name || '', workspace.assignment.title || '', JSON.stringify(response)]);
  });
  return { saved: true, responseCount: (workspace.responses || []).length, sheetName: ss.getName() };
}

function publishTask_(task) {
  if (!task || !task.taskId || !task.adminToken || !task.assignment || !task.class || !task.codes) {
    throw new Error('과제, 반, 접속 코드와 관리자 토큰이 필요합니다.');
  }
  const classId = String(task.class.id || '');
  const students = Array.isArray(task.class.students) ? task.class.students : [];
  if (!classId || !students.length) throw new Error('대상 반과 학생 명단을 먼저 확인해 주세요.');
  students.forEach(name => {
    if (!task.codes[name] || !/^\d{6}$/.test(String(task.codes[name]))) {
      throw new Error(`학생 접속 코드가 없거나 형식이 잘못됐습니다: ${String(name).slice(0, 40)}`);
    }
  });

  const sheet = ensureTaskSheet_(SpreadsheetApp.getActiveSpreadsheet());
  const rows = sheet.getDataRange().getValues();
  const existingIndex = rows.findIndex((row, index) => index > 0 && String(row[0]) === String(task.taskId));
  if (existingIndex > 0 && !constantTimeEqual_(String(rows[existingIndex][1]), String(task.adminToken))) {
    throw new Error('이 과제의 게시 권한을 확인할 수 없습니다. 새 과제 ID로 다시 게시해 주세요.');
  }
  const prior = existingIndex > 0 ? rows[existingIndex] : [];
  let recoveryCode = '';
  let recoveryHash = String(prior[9] || '');
  if (!recoveryHash) {
    recoveryCode = Utilities.getUuid().replace(/-/g, '').slice(0, 12).toUpperCase();
    recoveryHash = hashRecoveryCode_(recoveryCode);
  }
  const state = normalizeTaskState_(prior[11], prior[12]);
  const values = [task.taskId, task.adminToken, classId, String(task.class.name || ''),
    JSON.stringify(task.assignment), JSON.stringify(students), JSON.stringify(task.codes), new Date(),
    'published', recoveryHash, new Date(), state.status, JSON.stringify(state.intervals)];
  if (existingIndex > 0) sheet.getRange(existingIndex + 1, 1, 1, values.length).setValues([values]);
  else sheet.appendRow(values);
  return { published: true, taskId: task.taskId, className: String(task.class.name || ''), studentCount: students.length, recoveryCode: recoveryCode };
}

function saveTaskDraft_(task) {
  if (!task || !task.taskId || !task.class || !task.assignment) throw new Error('저장할 과제와 학급 정보를 확인해 주세요.');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureTaskSheet_(ss);
  const rows = sheet.getDataRange().getValues();
  const index = rows.findIndex((row, rowIndex) => rowIndex > 0 && String(row[0]) === String(task.taskId));
  const prior = index > 0 ? rows[index] : [];
  if (index > 0 && task.adminToken && !constantTimeEqual_(String(prior[1] || ''), String(task.adminToken))) {
    throw new Error('이 과제를 수정할 권한을 확인할 수 없습니다. 복구 코드로 불러온 과제인지 확인해 주세요.');
  }
  let recoveryCode = String(task.recoveryCode || '');
  let recoveryHash = String(prior[9] || '');
  let recoveryCodeIssued = false;
  if (!recoveryHash) {
    recoveryCode = Utilities.getUuid().replace(/-/g, '').slice(0, 12).toUpperCase();
    recoveryHash = hashRecoveryCode_(recoveryCode);
    recoveryCodeIssued = true;
  } else if (recoveryCode && !constantTimeEqual_(recoveryHash, hashRecoveryCode_(recoveryCode))) {
    throw new Error('과제 복구 코드가 맞지 않습니다. 저장된 과제를 불러온 뒤 다시 저장해 주세요.');
  }
  const adminToken = String(task.adminToken || prior[1] || (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  const classId = String(task.class.id || '');
  const students = Array.isArray(task.class.students) ? task.class.students : [];
  const codes = task.codes || {};
  const state = normalizeTaskState_(prior[11], prior[12]);
  const values = [String(task.taskId), adminToken, classId, String(task.class.name || ''),
    JSON.stringify(task.assignment), JSON.stringify(students), JSON.stringify(codes),
    prior[7] || '', String(prior[8] || 'draft'), recoveryHash, new Date(), state.status, JSON.stringify(state.intervals)];
  if (index > 0) sheet.getRange(index + 1, 1, 1, values.length).setValues([values]);
  else sheet.appendRow(values);
  return { saved: true, taskId: String(task.taskId), adminToken: adminToken, published: String(prior[8] || 'draft') === 'published',
    recoveryCode: recoveryCodeIssued ? recoveryCode : '', recoveryCodeIssued: recoveryCodeIssued };
}

function listSavedTasks_(recoveryCode) {
  const code = normalizeRecoveryCode_(recoveryCode);
  if (!code) throw new Error('과제 복구 코드를 입력해 주세요.');
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_.publishedTaskSheet);
  if (!sheet || sheet.getLastRow() < 2) return { tasks: [] };
  const hash = hashRecoveryCode_(code);
  const tasks = sheet.getDataRange().getValues().slice(1).filter(row => row[0] && row[9] && constantTimeEqual_(String(row[9]), hash))
    .map(row => ({ taskId: String(row[0]), classId: String(row[2]), className: String(row[3]),
      title: safeParse_(row[4], {}).title || '제목 없는 과제', status: String(row[8] || 'draft'), savedAt: row[10] || row[7] || '' }));
  return { tasks: tasks };
}

function loadSavedTask_(taskId, recoveryCode) {
  const code = normalizeRecoveryCode_(recoveryCode);
  if (!taskId || !code) throw new Error('과제 ID와 복구 코드가 필요합니다.');
  const record = findTask_(taskId);
  if (!record || !record.recoveryHash || !constantTimeEqual_(record.recoveryHash, hashRecoveryCode_(code))) {
    throw new Error('복구 코드로 해당 과제를 찾지 못했습니다. 코드와 이 Google Sheet 연결을 확인해 주세요.');
  }
  const adminToken = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  updateTaskAdminToken_(record.taskId, adminToken);
  return { task: { taskId: record.taskId, recoveryCode: code,
    class: { id: record.classId, name: record.className, students: record.students },
    codes: record.codes, assignment: record.assignment, published: record.status === 'published', adminToken: adminToken } };
}

function updateTaskAdminToken_(taskId, adminToken) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_.publishedTaskSheet);
  if (!sheet || sheet.getLastRow() < 2) throw new Error('저장된 과제 탭을 찾지 못했습니다.');
  const values = sheet.getDataRange().getValues();
  for (let row = values.length - 1; row >= 1; row--) {
    if (String(values[row][0]) === String(taskId)) {
      sheet.getRange(row + 1, 2).setValue(adminToken);
      return;
    }
  }
  throw new Error('저장된 과제를 찾지 못해 복구 권한을 갱신하지 못했습니다.');
}

function ensureTaskSheet_(spreadsheet) {
  if (!spreadsheet) throw new Error('이 Apps Script를 대상 Google Sheet에 연결해 주세요.');
  let sheet = spreadsheet.getSheetByName(CONFIG_.publishedTaskSheet);
  const headers = ['과제 ID', '관리자 토큰', '반 ID', '반 이름', '과제 JSON', '명단 JSON', '코드 JSON', '게시 시각', '게시 상태', '복구 코드 해시', '최근 저장', '수업 진행 상태', '진행 회차(JSON)'];
  if (!sheet) sheet = spreadsheet.insertSheet(CONFIG_.publishedTaskSheet);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastColumn() < headers.length) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

function normalizeTaskState_(status, intervalsJson) {
  const allowed = ['ready', 'running', 'paused', 'ended'];
  let intervals = [];
  try { intervals = JSON.parse(String(intervalsJson || '[]')); } catch (_) { intervals = []; }
  if (!Array.isArray(intervals)) intervals = [];
  return { status: allowed.includes(String(status)) ? String(status) : 'ready', intervals: intervals };
}

function getTaskState_(taskId) {
  const record = findTask_(taskId);
  if (!record) throw new Error('게시된 과제를 찾지 못했습니다.');
  const now = Date.now();
  const intervals = record.taskState.intervals || [];
  const elapsedMs = intervals.reduce((sum, interval) => {
    const start = Number(interval.start || 0);
    const end = interval.end == null && record.taskState.status === 'running' ? now : Number(interval.end || start);
    return sum + Math.max(0, end - start);
  }, 0);
  return { taskId: String(taskId), status: record.taskState.status,
    intervals: intervals, elapsedSeconds: Math.floor(elapsedMs / 1000), serverNow: now };
}

function setTaskState_(taskId, adminToken, command) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const record = findTask_(taskId);
    if (!record || !constantTimeEqual_(record.adminToken, String(adminToken || ''))) {
      throw new Error('과제 진행 상태를 바꿀 교사 권한을 확인할 수 없습니다. 과제를 다시 불러와 주세요.');
    }
    if (record.status !== 'published') throw new Error('학생에게 게시된 과제만 시작하거나 일시정지할 수 있습니다. 먼저 QR 게시를 해 주세요.');
    const state = record.taskState;
    const now = Date.now();
    const intervals = state.intervals || [];
    if (command === 'start') {
      if (state.status === 'ended') throw new Error('종료된 과제는 다시 시작할 수 없습니다. 새 과제를 만들어 다시 게시해 주세요.');
      if (state.status !== 'running') {
        intervals.push({ start: now, end: null });
        state.status = 'running';
      }
    } else if (command === 'pause') {
      if (state.status !== 'running') throw new Error('진행 중인 과제만 일시정지할 수 있습니다.');
      closeOpenInterval_(intervals, now);
      state.status = 'paused';
    } else if (command === 'end') {
      if (!['running', 'paused'].includes(state.status)) throw new Error('시작한 과제만 종료할 수 있습니다.');
      closeOpenInterval_(intervals, now);
      state.status = 'ended';
    } else {
      throw new Error('지원하지 않는 과제 진행 명령입니다.');
    }
    saveTaskStateToSheet_(taskId, state);
    return getTaskState_(taskId);
  } finally {
    lock.releaseLock();
  }
}

function closeOpenInterval_(intervals, endTime) {
  for (let i = intervals.length - 1; i >= 0; i--) {
    if (intervals[i].end == null) {
      intervals[i].end = Math.max(Number(intervals[i].start || endTime), endTime);
      return;
    }
  }
}

function saveTaskStateToSheet_(taskId, state) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_.publishedTaskSheet);
  if (!sheet) throw new Error('과제 게시 시트를 찾지 못했습니다.');
  const rows = sheet.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0]) !== String(taskId)) continue;
    sheet.getRange(i + 1, 12, 1, 2).setValues([[state.status, JSON.stringify(state.intervals)]]);
    sheet.getRange(i + 1, 11).setValue(new Date());
    return;
  }
  throw new Error('과제 게시 정보를 찾지 못했습니다.');
}

function normalizeRecoveryCode_(code) {
  return String(code || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 32);
}

function hashRecoveryCode_(code) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, normalizeRecoveryCode_(code));
  return Utilities.base64EncodeWebSafe(digest);
}

function safeParse_(value, fallback) {
  try { return JSON.parse(String(value || '')); } catch (_) { return fallback; }
}

function lookupTask_(taskId) {
  const record = findTask_(taskId);
  if (!record) throw new Error('게시된 과제를 찾지 못했습니다. 선생님이 QR을 새로 게시했는지 확인해 주세요.');
  const state = getTaskState_(taskId);
  return { taskId: record.taskId, classId: record.classId, className: record.className, assignment: record.assignment, taskState: state };
}

function verifyStudent_(taskId, code) {
  const id = String(taskId || '');
  const normalizedCode = String(code || '').replace(/\D/g, '');
  if (!id || !/^\d{6}$/.test(normalizedCode)) throw new Error('6자리 학생 접속 코드를 입력해 주세요.');
  const cache = CacheService.getScriptCache();
  const rateKey = `verify-count:${id}`;
  const attempts = Number(cache.get(rateKey) || 0);
  if (attempts >= 40) throw new Error('코드 확인 시도가 많아요. 잠시 후 다시 시도해 주세요.');
  cache.put(rateKey, String(attempts + 1), 600);

  const record = findTask_(id);
  if (!record) throw new Error('과제 링크가 만료되었거나 게시되지 않았습니다. 선생님께 새 QR을 요청해 주세요.');
  const studentName = record.students.find(name => constantTimeEqual_(String(record.codes[name] || ''), normalizedCode));
  if (!studentName) throw new Error('이 과제의 접속 코드를 확인할 수 없습니다. 반과 코드를 다시 확인해 주세요.');
  const sessionToken = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  cache.put(`student-session:${sessionToken}`, JSON.stringify({ taskId: id, studentName: studentName, classId: record.classId }), 21600);
  return { verified: true, sessionToken: sessionToken, studentName: studentName, classId: record.classId, className: record.className };
}

function submitResponse_(taskId, sessionToken, response) {
  const session = CacheService.getScriptCache().get(`student-session:${String(sessionToken || '')}`);
  if (!session) throw new Error('학생 확인 시간이 만료됐습니다. QR에서 코드를 다시 입력해 주세요.');
  const identity = JSON.parse(session);
  if (identity.taskId !== String(taskId || '') || !response || typeof response !== 'object') {
    throw new Error('접속 확인 세션과 과제 정보가 일치하지 않아 응답을 저장하지 않았습니다. QR에서 코드를 다시 확인해 주세요.');
  }
  const sheet = getOrCreateSheet_(SpreadsheetApp.getActiveSpreadsheet(), CONFIG_.liveResponseSheet,
    ['저장 시각', '과제 ID', '반 ID', '학생 이름', '응답 JSON']);
  const cleanResponse = {
    activityVersion: 2,
    answers: response.answers || {}, notes: String(response.notes || ''),
    events: response.events || [], pasteCount: Number(response.pasteCount || 0),
    copyAttemptCount: Number(response.copyAttemptCount || 0),
    awayCount: Number(response.awayCount || 0), awaySeconds: Number(response.awaySeconds || 0),
    attachments: response.attachments || [], aiUse: String(response.aiUse || '미응답'),
    aiUseNote: String(response.aiUseNote || ''), score: '', status: 'pending', time: new Date().toISOString()
  };
  // 학생 이름과 반은 브라우저에서 전달된 값을 사용하지 않고 서버 세션에서만 가져옵니다.
  sheet.appendRow([new Date(), identity.taskId, identity.classId, identity.studentName, JSON.stringify(cleanResponse)]);
  return { saved: true, status: 'pending', submittedAt: cleanResponse.time };
}

function getTaskResponses_(taskId, adminToken) {
  const record = findTask_(taskId);
  if (!record || !constantTimeEqual_(record.adminToken, String(adminToken || ''))) {
    throw new Error('응답 조회 권한이 없습니다. 교사용 게시 토큰을 확인해 주세요.');
  }
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_.liveResponseSheet);
  if (!sheet || sheet.getLastRow() < 2) return { responses: [] };
  const rows = sheet.getDataRange().getValues();
  const latest = new Map();
  rows.slice(1).forEach(row => {
    if (String(row[1]) !== String(taskId)) return;
    const name = String(row[3]);
    let parsed = {};
    try { parsed = JSON.parse(String(row[4] || '{}')); } catch (_) { return; }
    latest.set(name, { ...parsed, name: name, classId: record.classId, taskId: String(taskId), time: parsed.time || new Date(row[0]).toISOString(), local: false });
  });
  return { responses: Array.from(latest.values()) };
}

function saveGrade_(taskId, adminToken, studentName, grade) {
  const record = findTask_(taskId);
  if (!record || !constantTimeEqual_(record.adminToken, String(adminToken || ''))) {
    throw new Error('채점 결과를 저장할 교사 권한을 확인할 수 없습니다.');
  }
  if (!record.students.includes(String(studentName || '')) || !grade) throw new Error('대상 학생 또는 채점 결과를 확인할 수 없습니다.');
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG_.liveResponseSheet);
  if (!sheet || sheet.getLastRow() < 2) throw new Error('저장할 학생 응답이 없습니다.');
  const rows = sheet.getDataRange().getValues();
  let latest = null;
  rows.slice(1).forEach(row => {
    if (String(row[1]) === String(taskId) && String(row[3]) === String(studentName)) {
      try { latest = JSON.parse(String(row[4] || '{}')); } catch (_) { /* 잘못된 이전 응답은 건너뜁니다. */ }
    }
  });
  if (!latest && !record.students.includes(String(studentName))) throw new Error('해당 반 명단에 학생이 없습니다.');
  if (!latest) latest = {};
  if (grade.response && typeof grade.response === 'object') {
    const source = grade.response;
    latest.activityVersion = Number(source.activityVersion || latest.activityVersion || 2);
    latest.answers = source.answers || latest.answers || {};
    latest.notes = String(source.notes || latest.notes || '');
    latest.events = source.events || latest.events || [];
    latest.pasteCount = Number(source.pasteCount ?? latest.pasteCount ?? 0);
    latest.copyAttemptCount = Number(source.copyAttemptCount ?? latest.copyAttemptCount ?? 0);
    latest.awayCount = Number(source.awayCount ?? latest.awayCount ?? 0);
    latest.awaySeconds = Number(source.awaySeconds ?? latest.awaySeconds ?? 0);
    latest.attachments = source.attachments || latest.attachments || [];
    latest.aiUse = String(source.aiUse || latest.aiUse || '미응답');
    latest.aiUseNote = String(source.aiUseNote || latest.aiUseNote || '');
    latest.time = source.time || latest.time || new Date().toISOString();
  }
  latest.score = String(grade.score ?? '');
  latest.feedback = String(grade.feedback || '');
  latest.competency = String(grade.competency || '');
  latest.rubricSelections = grade.rubricSelections || {};
  latest.status = String(grade.status || 'pending');
  latest.gradedAt = new Date().toISOString();
  sheet.appendRow([new Date(), String(taskId), record.classId, String(studentName), JSON.stringify(latest)]);
  return { saved: true, studentName: String(studentName), score: latest.score, status: latest.status };
}

function findTask_(taskId) {
  if (!taskId) return null;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('웹 앱을 대상 Google Sheet에 바인딩한 Apps Script에서 배포해 주세요.');
  const sheet = ss.getSheetByName(CONFIG_.publishedTaskSheet);
  if (!sheet || sheet.getLastRow() < 2) return null;
  const rows = sheet.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0]) !== String(taskId)) continue;
    return {
      taskId: String(rows[i][0]), adminToken: String(rows[i][1]), classId: String(rows[i][2]),
      className: String(rows[i][3]), assignment: JSON.parse(String(rows[i][4] || '{}')),
      students: JSON.parse(String(rows[i][5] || '[]')), codes: JSON.parse(String(rows[i][6] || '{}')),
      status: String(rows[i][8] || 'published'), recoveryHash: String(rows[i][9] || ''),
      taskState: normalizeTaskState_(rows[i][11], rows[i][12])
    };
  }
  return null;
}

function constantTimeEqual_(left, right) {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

function getOrCreateSheet_(spreadsheet, name, headers) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) sheet = spreadsheet.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function validateAiInput_(data) {
  if (!data || !Array.isArray(data.criteria) || !Array.isArray(data.responses)) {
    throw new Error('문항 기준과 가명 처리된 학생 답변이 필요합니다.');
  }
  if (data.responses.length > 30) throw new Error('한 번에 채점할 문항 수가 너무 많습니다.');
}

function answerToParent_(message, nonce) {
  const payload = JSON.stringify({ ...message, nonce: nonce || '' }).replace(/</g, '\\u003c');
  const html = `<script>window.top.postMessage(${payload}, '*');</script><p>요청을 처리했습니다. 창을 닫아도 됩니다.</p>`;
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function safeError_(error) {
  return String(error && error.message ? error.message : error).slice(0, 500);
}
