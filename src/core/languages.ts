import type { ErrorKind } from './types';

export interface UiStrings {
  placeholder: string;
  send: string;
  reply: string;
  turnPhone: string;
  translating: string;
  couldNotTranslate: string;
  notDelivered: string;
  retry: string;
  pleaseWait: string;
  settings: string;
  errors: Record<ErrorKind, string>;
  listen: string;
  listening: string;
  recording: string;
  reconnecting: string;
  paused: string;
  speaker: string;
  renameSpeaker: string;
  /** Why listening stopped; shown on the owner's half only. */
  listenStopped: Record<ListenStop, string>;
}

export type ListenStop = 'mic' | 'auth' | 'connect' | 'replaced';

export interface Language {
  code: string; // BCP-47
  endonym: string;
  promptName: string;
  promptNotes: string;
  /** Shown in the composer when the typed text has Latin letters but none of this script. */
  keyboardHint?: { script: RegExp; text: string };
  ui: UiStrings;
}

// To add a language: add an entry here with every string. Have a native speaker review the copy.
export const LANGUAGES: readonly Language[] = [
  {
    code: 'en',
    endonym: 'English',
    promptName: 'English',
    promptNotes: 'English: natural spoken English; keep warmth and politeness markers.',
    ui: {
      placeholder: 'Type a message',
      send: 'Send',
      reply: 'Reply',
      turnPhone: 'Tap, then turn the phone toward you',
      translating: 'Translating…',
      couldNotTranslate: "Couldn't translate",
      notDelivered: 'Not delivered',
      retry: 'Retry',
      pleaseWait: 'One moment, please',
      settings: 'Settings',
      listen: 'Listen',
      listening: 'Listening',
      recording: 'Recording',
      reconnecting: 'Reconnecting…',
      paused: 'Paused · tap the mic to resume',
      speaker: 'Speaker',
      renameSpeaker: 'Name this speaker',
      listenStopped: {
        mic: "Microphone blocked. Allow it in the browser's site settings.",
        auth: 'nunchi-ears rejected the token. Check Settings.',
        connect: "Can't reach nunchi-ears. Is it running on your Mac?",
        replaced: 'Listening moved to another device.',
      },
      errors: {
        auth: 'API key rejected. Check it in Settings.',
        balance: 'Your API balance is empty.',
        rate: 'Too many requests. Wait a moment and retry.',
        config: 'Check the model and base URL in Settings.',
        server: 'The translation service had a problem.',
        network: 'No connection. Check the internet and retry.',
        timeout: 'The translation took too long.',
        empty: 'The translation came back empty.',
        interrupted: 'The translation was interrupted.',
      },
    },
  },
  {
    code: 'tr',
    endonym: 'Türkçe',
    promptName: 'Turkish',
    promptNotes:
      'Turkish: mirror the speaker\'s level for "you": casual speech (Korean 반말) → sen, polite speech (존댓말) → siz. Toward elders default to siz.',
    ui: {
      placeholder: 'Mesajınızı yazın',
      send: 'Gönder',
      reply: 'Yanıtla',
      turnPhone: 'Dokunun, sonra telefonu kendinize çevirin',
      translating: 'Çevriliyor…',
      couldNotTranslate: 'Çevrilemedi',
      notDelivered: 'İletilemedi',
      retry: 'Tekrar dene',
      pleaseWait: 'Lütfen biraz bekleyin',
      settings: 'Ayarlar',
      listen: 'Dinle',
      listening: 'Dinleniyor',
      recording: 'Kaydediliyor',
      reconnecting: 'Yeniden bağlanıyor…',
      paused: 'Duraklatıldı · devam için mikrofona dokunun',
      speaker: 'Konuşmacı',
      renameSpeaker: 'Bu konuşmacıya ad verin',
      listenStopped: {
        mic: 'Mikrofon engelli. Tarayıcının site ayarlarından izin verin.',
        auth: 'nunchi-ears şifreyi reddetti. Ayarları kontrol edin.',
        connect: "nunchi-ears'a ulaşılamıyor. Mac'inizde çalışıyor mu?",
        replaced: 'Dinleme başka bir cihaza geçti.',
      },
      errors: {
        auth: 'API anahtarı reddedildi. Ayarlardan kontrol edin.',
        balance: 'API bakiyeniz bitmiş.',
        rate: 'Çok fazla istek. Biraz bekleyip tekrar deneyin.',
        config: 'Ayarlardan modeli ve API adresini kontrol edin.',
        server: 'Çeviri servisinde bir sorun oluştu.',
        network: 'Bağlantı yok. İnterneti kontrol edip tekrar deneyin.',
        timeout: 'Çeviri çok uzun sürdü.',
        empty: 'Çeviri boş döndü.',
        interrupted: 'Çeviri yarıda kesildi.',
      },
    },
  },
  {
    code: 'ko',
    endonym: '한국어',
    promptName: 'Korean',
    promptNotes:
      "Korean: toward elders or a partner's parents use 해요체 with honorific -시- and honorific words " +
      '(드시다, 계시다, 주무시다, 말씀, 연세, 댁) and humble forms for the speaker (저/제가, 드리다, 여쭤보다); ' +
      '합쇼체 only in set phrases (감사합니다, 잘 먹겠습니다). Address a partner\'s parents as 어머님/아버님, ' +
      "or 두 분 for both. The speaker's own family is humble: 저희 어머니, 저희 아버지, 저희 가족 (never 어머님/아버님 " +
      'for them). Never render "you" as 당신, 너, 그쪽 or 자기; omit the subject as natural Korean does.',
    keyboardHint: { script: /[가-힣ㄱ-ㆎ]/u, text: '🌐 키를 눌러 한글 자판으로 바꿔 주세요' },
    ui: {
      placeholder: '메시지를 입력하세요',
      send: '보내기',
      reply: '답장하기',
      turnPhone: '누른 다음 휴대폰을 내 쪽으로 돌려 주세요',
      translating: '번역 중이에요…',
      couldNotTranslate: '번역하지 못했어요',
      notDelivered: '전송되지 않았어요',
      retry: '다시 시도',
      pleaseWait: '잠시만 기다려 주세요',
      settings: '설정',
      listen: '듣기',
      listening: '듣고 있어요',
      recording: '녹음 중',
      reconnecting: '다시 연결 중이에요…',
      paused: '일시 정지됨',
      speaker: '화자',
      renameSpeaker: '이 화자의 이름을 입력하세요',
      listenStopped: {
        mic: '마이크가 차단되어 있어요. 브라우저 사이트 설정에서 허용해 주세요.',
        auth: 'nunchi-ears가 토큰을 거부했어요. 설정을 확인해 주세요.',
        connect: 'nunchi-ears에 연결할 수 없어요. Mac에서 실행 중인지 확인해 주세요.',
        replaced: '다른 기기에서 듣기를 시작했어요.',
      },
      errors: {
        auth: 'API 키가 거부되었어요. 설정에서 확인해 주세요.',
        balance: 'API 잔액이 부족해요.',
        rate: '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.',
        config: '설정에서 모델과 API 주소를 확인해 주세요.',
        server: '번역 서비스에 문제가 생겼어요.',
        network: '인터넷 연결을 확인하고 다시 시도해 주세요.',
        timeout: '번역이 너무 오래 걸렸어요.',
        empty: '번역 결과가 비어 있어요.',
        interrupted: '번역이 중단되었어요.',
      },
    },
  },
];

const ENGLISH = LANGUAGES[0]!;

export function language(code: string): Language {
  return LANGUAGES.find((l) => l.code === code) ?? ENGLISH;
}

export function needsKeyboardHint(code: string, text: string): boolean {
  const hint = language(code).keyboardHint;
  return Boolean(hint) && /[A-Za-z]/.test(text) && !hint!.script.test(text);
}
