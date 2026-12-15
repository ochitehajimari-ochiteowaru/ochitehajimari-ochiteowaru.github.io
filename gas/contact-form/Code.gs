/**
 * 『おちてはじまり、おちておわる。』公式サイトのお問い合わせフォームを受け取り、
 * スプレッドシートへ保存してメールで通知する。
 *
 * 前提:
 * - このスクリプトは、保存先スプレッドシートに紐付けて使う。
 * - ウェブアプリとしてデプロイし、実行ユーザーは自分、
 *   アクセスできるユーザーは全員にする。
 *
 * スクリプトプロパティ（任意）:
 * - NOTIFY_EMAIL: 通知先メールアドレス。複数へ送る場合はカンマ区切り。
 *   未設定の場合は下記の既定の通知先へ送る。
 */

const CONTACT_SHEET_NAME = 'お問い合わせ';
const CONTACT_HEADERS = [
  '受付日時',
  'お問い合わせ種別',
  'その他の種別',
  'メールアドレス',
  'お問い合わせ内容',
  'バグの内容',
  '端末情報',
  '画像・映像リンク',
  '法人名',
  'ご担当部署名',
  'ご担当者名',
  '回答期限',
  'メール通知'
];
const CONTACT_TYPES = [
  'ゲームについてのお問い合わせ',
  'バグについてのご報告',
  'タイトルロゴについてのお問い合わせ',
  '法人様からのお問い合わせ',
  'その他'
];
const CONTACT_DEFAULT_NOTIFY_EMAIL = 'ochitehajimari.ochiteowaru@gmail.com';
const CONTACT_MAX_BODY_LENGTH = 30000;
const CONTACT_MIN_FILL_MILLISECONDS = 3000;
const CONTACT_MAX_FILL_MILLISECONDS = 2 * 60 * 60 * 1000;
const CONTACT_DUPLICATE_SECONDS = 10 * 60;

/**
 * 最初に1回だけ実行する。保存用シートと見出しを作る。
 */
function setupContactSheet() {
  const sheet = getContactSheet_();
  sheet.setFrozenRows(1);
  const widths = [150, 220, 160, 240, 420, 420, 300, 300, 200, 180, 160, 120, 160];
  widths.forEach(function (width, index) {
    sheet.setColumnWidths(index + 1, 1, width);
  });
  Logger.log('保存用シート「' + CONTACT_SHEET_NAME + '」を用意しました。');
}

/**
 * 動作確認用。個人情報は返さない。
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    service: 'ochite-contact-form'
  });
}

/**
 * ホームページのフォームからの送信を受け取る。
 * ブラウザ側はCORSの事前確認を避けるため、JSONをtext/plainで送る。
 */
function doPost(e) {
  try {
    const payload = parsePayload_(e);

    // 人には見えない入力欄。埋まっている送信は保存も通知もしない。
    if (String(payload.website || '').trim()) {
      return jsonResponse_({ ok: true });
    }

    const contact = validateContact_(payload);
    const duplicateKey = duplicateKey_(contact);
    const cache = CacheService.getScriptCache();

    if (cache.get(duplicateKey)) {
      return jsonResponse_({ ok: true, duplicate: true });
    }

    const receivedAt = new Date();
    const row = appendContact_(receivedAt, contact);
    cache.put(duplicateKey, '1', CONTACT_DUPLICATE_SECONDS);

    let mailNotified = true;
    try {
      sendNotificationMail_(receivedAt, contact);
      updateMailStatus_(row, '送信済み');
    } catch (error) {
      mailNotified = false;
      Logger.log('メール通知に失敗しました（行' + row + '）: ' + error);
      updateMailStatus_(row, '失敗: ' + String(error).slice(0, 200));
    }

    return jsonResponse_({
      ok: true,
      mailNotified: mailNotified
    });
  } catch (error) {
    Logger.log('お問い合わせの受付に失敗しました: ' + error);
    return jsonResponse_({
      ok: false,
      message: error && error.userMessage
        ? error.userMessage
        : '送信できませんでした。時間をおいて、もう一度お試しください。'
    });
  }
}

/**
 * 設定確認用。実行すると通知先へテストメールが届く。
 */
function sendContactMailTest() {
  MailApp.sendEmail({
    to: getNotifyEmail_(),
    subject: '[おちてはじまり、おちておわる。] お問い合わせフォームのメール通知テスト',
    body: 'お問い合わせフォームのメール通知テストです。'
  });
}

function parsePayload_(e) {
  if (!e) {
    throw userError_('送信内容を確認できませんでした。');
  }

  const contents = e.postData && e.postData.contents
    ? String(e.postData.contents)
    : '';

  if (contents.length > CONTACT_MAX_BODY_LENGTH) {
    throw userError_('送信内容が長すぎます。');
  }

  if (contents) {
    try {
      return JSON.parse(contents);
    } catch (error) {
      throw userError_('送信内容を確認できませんでした。');
    }
  }

  return e.parameter || {};
}

function validateContact_(payload) {
  const startedAt = Number(payload.startedAt || 0);
  const elapsed = Date.now() - startedAt;

  if (!startedAt || elapsed < CONTACT_MIN_FILL_MILLISECONDS ||
      elapsed > CONTACT_MAX_FILL_MILLISECONDS) {
    throw userError_(
      '送信できませんでした。ページを再読み込みして、もう一度お試しください。'
    );
  }

  if (normalizeSingleLine_(payload.consent) !== '同意した') {
    throw userError_('内容をご確認いただき、同意を選択してください。');
  }

  const contact = {
    type: normalizeSingleLine_(payload.type),
    typeOther: normalizeSingleLine_(payload.typeOther),
    email: normalizeSingleLine_(payload.email).toLowerCase(),
    message: String(payload.message || '').trim(),
    bugContent: String(payload.bugContent || '').trim(),
    device: String(payload.device || '').trim(),
    attachmentLink: normalizeSingleLine_(payload.attachmentLink),
    company: normalizeSingleLine_(payload.company),
    department: normalizeSingleLine_(payload.department),
    contactPerson: normalizeSingleLine_(payload.contactPerson),
    deadline: normalizeSingleLine_(payload.deadline)
  };

  if (contact.type && CONTACT_TYPES.indexOf(contact.type) === -1) {
    throw userError_('お問い合わせ種別を選択してください。');
  }

  if (contact.typeOther.length > 100) {
    throw userError_('その他の種別を100文字以内で入力してください。');
  }

  const isBug = contact.type === 'バグについてのご報告';
  const isCorporate = contact.type === '法人様からのお問い合わせ';

  if (contact.email &&
      (contact.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email))) {
    throw userError_('メールアドレスを正しく入力してください。');
  }

  if (isCorporate) {
    if (!contact.email) {
      throw userError_('メールアドレスを入力してください。');
    }
    if (!contact.company || contact.company.length > 200) {
      throw userError_('法人名を200文字以内で入力してください。');
    }
    if (!contact.department || contact.department.length > 200) {
      throw userError_('ご担当部署名を200文字以内で入力してください。');
    }
    if (!contact.contactPerson || contact.contactPerson.length > 100) {
      throw userError_('ご担当者名を100文字以内で入力してください。');
    }
    if (contact.deadline &&
        !/^\d{4}-\d{2}-\d{2}$/.test(contact.deadline)) {
      throw userError_('回答期限を正しく入力してください。');
    }
  }

  if (isBug) {
    if (!contact.bugContent || contact.bugContent.length > 5000) {
      throw userError_('バグの内容を5000文字以内で入力してください。');
    }
    if (!contact.device || contact.device.length > 2000) {
      throw userError_('端末情報を2000文字以内で入力してください。');
    }
    if (contact.attachmentLink &&
        (contact.attachmentLink.length > 1000 ||
          !/^https?:\/\/[^\s]+$/.test(contact.attachmentLink))) {
      throw userError_('画像・映像のリンクをURL形式で入力してください。');
    }
    contact.message = '';
  } else {
    if (!contact.message || contact.message.length > 5000) {
      throw userError_('お問い合わせ内容を5000文字以内で入力してください。');
    }
    contact.bugContent = '';
    contact.device = '';
    contact.attachmentLink = '';
  }

  if (!isCorporate) {
    contact.company = '';
    contact.department = '';
    contact.contactPerson = '';
    contact.deadline = '';
  }

  if (contact.type !== 'その他') {
    contact.typeOther = '';
  }

  return contact;
}

function appendContact_(receivedAt, contact) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const sheet = getContactSheet_();
    sheet.appendRow([
      receivedAt,
      contact.type || '未選択',
      safeCellValue_(contact.typeOther),
      safeCellValue_(contact.email),
      safeCellValue_(contact.message),
      safeCellValue_(contact.bugContent),
      safeCellValue_(contact.device),
      safeCellValue_(contact.attachmentLink),
      safeCellValue_(contact.company),
      safeCellValue_(contact.department),
      safeCellValue_(contact.contactPerson),
      contact.deadline,
      '未通知'
    ]);
    const row = sheet.getLastRow();
    sheet.getRange(row, 1).setNumberFormat('yyyy/mm/dd hh:mm:ss');
    sheet.getRange(row, 5).setWrap(true);
    sheet.getRange(row, 6).setWrap(true);
    sheet.getRange(row, 7).setWrap(true);
    return row;
  } finally {
    lock.releaseLock();
  }
}

function updateMailStatus_(row, status) {
  try {
    getContactSheet_().getRange(row, CONTACT_HEADERS.length).setValue(status);
  } catch (error) {
    Logger.log('メール通知状態の記録に失敗しました（行' + row + '）: ' + error);
  }
}

function getContactSheet_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

  if (!spreadsheet) {
    throw new Error(
      '保存先スプレッドシートに紐付けたApps Scriptプロジェクトで実行してください。'
    );
  }

  let sheet = spreadsheet.getSheetByName(CONTACT_SHEET_NAME);

  if (!sheet) {
    sheet = spreadsheet.insertSheet(CONTACT_SHEET_NAME);
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, CONTACT_HEADERS.length)
      .setValues([CONTACT_HEADERS])
      .setFontWeight('bold');
  } else {
    const headers = sheet.getRange(1, 1, 1, CONTACT_HEADERS.length)
      .getValues()[0];
    const matches = CONTACT_HEADERS.every(function (header, index) {
      return headers[index] === header;
    });

    if (!matches) {
      throw new Error(
        'シート「' + CONTACT_SHEET_NAME + '」の1行目が見出しと一致しません。'
      );
    }
  }

  return sheet;
}

function getNotifyEmail_() {
  const properties = PropertiesService.getScriptProperties();
  const notifyEmail = String(
    properties.getProperty('NOTIFY_EMAIL') || CONTACT_DEFAULT_NOTIFY_EMAIL
  ).trim();

  const addresses = notifyEmail.split(',').map(function (address) {
    return address.trim();
  }).filter(function (address) {
    return address;
  });

  const valid = addresses.length > 0 && addresses.every(function (address) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address);
  });

  if (!valid) {
    throw new Error('通知先メールアドレスが正しくありません。');
  }

  return addresses.join(',');
}

function sendNotificationMail_(receivedAt, contact) {
  const submittedAt = Utilities.formatDate(
    receivedAt,
    'Asia/Tokyo',
    'yyyy/MM/dd HH:mm'
  );

  const lines = [
    '『おちてはじまり、おちておわる。』公式サイトのお問い合わせフォームから送信がありました。',
    '',
    '受付日時：' + submittedAt,
    'お問い合わせ種別：' + (contact.type || '未選択')
  ];

  if (contact.typeOther) {
    lines.push('その他の種別：' + contact.typeOther);
  }
  lines.push('メールアドレス：' + (contact.email || '未入力'));

  if (contact.company) {
    lines.push('法人名：' + contact.company);
    lines.push('ご担当部署名：' + contact.department);
    lines.push('ご担当者名：' + contact.contactPerson);
  }
  if (contact.deadline) {
    lines.push('回答期限：' + contact.deadline);
  }

  if (contact.message) {
    lines.push('', 'お問い合わせ内容：', contact.message);
  }
  if (contact.bugContent) {
    lines.push('', 'バグの内容：', contact.bugContent);
    lines.push('', '端末情報：', contact.device);
  }
  if (contact.attachmentLink) {
    lines.push('', '画像・映像リンク：', contact.attachmentLink);
  }

  const mail = {
    to: getNotifyEmail_(),
    subject: '[おちてはじまり、おちておわる。] お問い合わせ（' +
      (contact.type || '未選択') + '）',
    body: lines.join('\n')
  };

  if (contact.email) {
    mail.replyTo = contact.email;
  }

  MailApp.sendEmail(mail);
}

function duplicateKey_(contact) {
  const source = [
    contact.type,
    contact.email,
    contact.message,
    contact.bugContent
  ].join('\n');
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    source,
    Utilities.Charset.UTF_8
  );
  const hex = digest.map(function (byte) {
    const value = byte < 0 ? byte + 256 : byte;
    return ('0' + value.toString(16)).slice(-2);
  }).join('');

  return 'contact-duplicate:' + hex;
}

function normalizeSingleLine_(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function safeCellValue_(value) {
  const text = String(value || '');
  return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}

function userError_(message) {
  const error = new Error(message);
  error.userMessage = message;
  return error;
}

function jsonResponse_(value) {
  return ContentService
    .createTextOutput(JSON.stringify(value))
    .setMimeType(ContentService.MimeType.JSON);
}
