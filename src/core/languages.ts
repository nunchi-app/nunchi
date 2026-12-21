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
  connecting: string;
  reconnecting: string;
  paused: string;
  speaker: string;
  renameSpeaker: string;
  speakerTitle: string;
  rememberVoice: string;
  rememberHelp: string;
  rememberedHelp: string;
  forgetVoice: string;
  forgetConfirm: string;
  rememberedVoices: string;
  voiceErrors: Record<VoiceError, string>;
  /** Why listening stopped; shown on the owner's half only. */
  listenStopped: Record<ListenStop, string>;
  room: RoomStrings;
}

/** Two-phone mode. */
export interface RoomStrings {
  title: string;
  help: string;
  share: string;
  copied: string;
  /** `{n}` is the number of connected phones. */
  phones: string;
  joined: string;
  end: string;
  endConfirm: string;
  close: string;
  stopped: Record<'outdated' | 'replaced' | 'ended', string>;
  /** The rest is for the guest phone. */
  waiting: string;
  lost: string;
  over: string;
  textSize: string;
}

/** `cloudAuth`, `cloudConnect` and `quota` name the cloud engine through `{engine}`. */
export type ListenStop = 'mic' | 'auth' | 'quota' | 'connect' | 'replaced' | 'cloudAuth' | 'cloudConnect';
export type VoiceError = 'too_short' | 'full' | 'save' | 'off';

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
      connecting: 'Connecting…',
      reconnecting: 'Reconnecting…',
      paused: 'Paused · tap the mic to resume',
      speaker: 'Speaker',
      renameSpeaker: 'Name this speaker',
      speakerTitle: 'Speaker',
      rememberVoice: 'Remember this voice on this Mac',
      rememberHelp: 'Ask them first. Only a voice fingerprint is kept, on your Mac; forget it any time.',
      rememberedHelp: 'Recognised in later sessions on this Mac.',
      forgetVoice: 'Forget this voice',
      forgetConfirm: 'Forget the voice of {name}? Its voice will no longer be recognised on this Mac.',
      rememberedVoices: 'Remembered voices',
      voiceErrors: {
        too_short: 'Not enough speech from this person yet. Try again after a few sentences.',
        full: 'This Mac already remembers 20 voices. Forget one first.',
        save: 'Could not save on the Mac.',
        off: 'Voice memory is off on the Mac.',
      },
      listenStopped: {
        mic: "Microphone blocked. Allow it in the browser's site settings.",
        auth: 'nunchi-ears rejected the token. Check Settings.',
        quota: '{engine} stopped: check your {engine} balance and limits.',
        connect: "Can't reach nunchi-ears. Is it running on your Mac?",
        replaced: 'Listening moved to another device.',
        cloudAuth: '{engine} rejected the API key. Check Settings.',
        cloudConnect: "Can't reach {engine}. Check the internet connection.",
      },
      room: {
        title: 'Second phone',
        help: "Scan this with the other phone's camera. It shows what is said from now on. Anyone with this code can read along until you end it.",
        share: 'Share link',
        copied: 'Link copied',
        phones: 'Connected phones: {n}',
        joined: 'A phone joined.',
        end: 'End for everyone',
        endConfirm: 'End for every connected phone? They will need a new code to come back.',
        close: 'Close',
        stopped: {
          outdated: 'Update nunchi-ears on your Mac, then try again.',
          replaced: 'Open in another window or on another phone.',
          ended: 'This room has ended.',
        },
        waiting: 'Waiting for the other phone…',
        lost: "Can't connect. Please scan the code again.",
        over: 'The conversation has ended. You can close this page.',
        textSize: 'Text size',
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
      connecting: 'Bağlanıyor…',
      reconnecting: 'Yeniden bağlanıyor…',
      paused: 'Duraklatıldı · devam için mikrofona dokunun',
      speaker: 'Konuşmacı',
      renameSpeaker: 'Bu konuşmacıya ad verin',
      speakerTitle: 'Konuşmacı',
      rememberVoice: 'Bu sesi bu Mac’te hatırla',
      rememberHelp: 'Önce kendisine sorun. Yalnızca bir ses parmak izi bu Mac’te saklanır; istediğiniz zaman unutturabilirsiniz.',
      rememberedHelp: 'Bu Mac’te sonraki oturumlarda tanınır.',
      forgetVoice: 'Bu sesi unut',
      forgetConfirm: '{name} adlı kişinin sesi unutulsun mu? Sesi artık bu Mac’te tanınmayacak.',
      rememberedVoices: 'Hatırlanan sesler',
      voiceErrors: {
        too_short: 'Bu kişiden henüz yeterince konuşma yok. Birkaç cümleden sonra tekrar deneyin.',
        full: 'Bu Mac zaten 20 ses hatırlıyor. Önce birini unutun.',
        save: 'Mac’e kaydedilemedi.',
        off: 'Ses belleği Mac’te kapalı.',
      },
      listenStopped: {
        mic: 'Mikrofon engelli. Tarayıcının site ayarlarından izin verin.',
        auth: 'nunchi-ears şifreyi reddetti. Ayarları kontrol edin.',
        quota: '{engine} durdu: {engine} bakiyenizi ve limitlerinizi kontrol edin.',
        connect: "nunchi-ears'a ulaşılamıyor. Mac'inizde çalışıyor mu?",
        replaced: 'Dinleme başka bir cihaza geçti.',
        cloudAuth: '{engine} API anahtarını reddetti. Ayarları kontrol edin.',
        cloudConnect: '{engine} hizmetine ulaşılamıyor. İnternet bağlantısını kontrol edin.',
      },
      room: {
        title: 'İkinci telefon',
        help: 'Bu kodu diğer telefonun kamerasıyla okutun. O telefonda yalnızca bundan sonra konuşulanlar görünür. Siz bitirene kadar bu koda sahip olan herkes okuyabilir.',
        share: 'Bağlantıyı paylaş',
        copied: 'Bağlantı kopyalandı',
        phones: 'Bağlı telefon: {n}',
        joined: 'Bir telefon bağlandı.',
        end: 'Herkes için bitir',
        endConfirm: 'Bağlı tüm telefonlar için bitirilsin mi? Geri dönmek için yeni bir kod gerekir.',
        close: 'Kapat',
        stopped: {
          outdated: "Mac'inizdeki nunchi-ears'ı güncelleyip tekrar deneyin.",
          replaced: 'Başka bir pencerede veya telefonda açıldı.',
          ended: 'Bu oturum sona erdi.',
        },
        waiting: 'Diğer telefon bekleniyor…',
        lost: 'Bağlanılamıyor. Lütfen kodu yeniden okutun.',
        over: 'Konuşma sona erdi. Bu sayfayı kapatabilirsiniz.',
        textSize: 'Yazı boyutu',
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
      connecting: '연결 중이에요…',
      reconnecting: '다시 연결 중이에요…',
      paused: '일시 정지됨',
      speaker: '화자',
      renameSpeaker: '이 화자의 이름을 입력하세요',
      speakerTitle: '화자',
      rememberVoice: '이 목소리를 이 Mac에 기억하기',
      rememberHelp: '먼저 본인에게 물어보세요. 목소리 지문만 이 Mac에 저장되며, 언제든지 잊을 수 있어요.',
      rememberedHelp: '이 Mac에서 다음 세션에도 알아봐요.',
      forgetVoice: '이 목소리 잊기',
      forgetConfirm: '{name} 님의 목소리를 잊을까요? 이 Mac에서 더 이상 이 목소리를 알아보지 않아요.',
      rememberedVoices: '기억한 목소리',
      voiceErrors: {
        too_short: '이 사람의 말이 아직 충분하지 않아요. 몇 문장 더 이야기한 뒤 다시 시도해 주세요.',
        full: '이 Mac은 이미 목소리 20개를 기억하고 있어요. 먼저 하나를 잊어 주세요.',
        save: 'Mac에 저장하지 못했어요.',
        off: 'Mac에서 목소리 기억이 꺼져 있어요.',
      },
      listenStopped: {
        mic: '마이크가 차단되어 있어요. 브라우저 사이트 설정에서 허용해 주세요.',
        auth: 'nunchi-ears가 토큰을 거부했어요. 설정을 확인해 주세요.',
        quota: '{engine}: 사용이 중지되었어요. {engine} 잔액과 한도를 확인해 주세요.',
        connect: 'nunchi-ears에 연결할 수 없어요. Mac에서 실행 중인지 확인해 주세요.',
        replaced: '다른 기기에서 듣기를 시작했어요.',
        cloudAuth: '{engine}: API 키가 거부되었어요. 설정을 확인해 주세요.',
        cloudConnect: '{engine}에 연결할 수 없어요. 인터넷 연결을 확인해 주세요.',
      },
      room: {
        title: '다른 휴대폰에서 보기',
        help: '다른 휴대폰 카메라로 이 코드를 찍어 주세요. 지금부터 나누는 대화만 보여요. 끝내기 전까지는 이 코드가 있는 사람은 누구나 볼 수 있어요.',
        share: '링크 공유',
        copied: '링크를 복사했어요',
        phones: '연결된 휴대폰: {n}대',
        joined: '휴대폰이 연결되었어요.',
        end: '모두 끝내기',
        endConfirm: '연결된 모든 휴대폰에서 끝낼까요? 다시 보려면 새 코드가 필요해요.',
        close: '닫기',
        stopped: {
          outdated: 'Mac의 nunchi-ears를 업데이트한 뒤 다시 시도해 주세요.',
          replaced: '다른 창이나 휴대폰에서 열렸어요.',
          ended: '이 연결은 끝났어요.',
        },
        waiting: '상대방 휴대폰을 기다리고 있어요',
        lost: '연결할 수 없어요. 코드를 다시 찍어 주세요.',
        over: '대화가 끝났어요. 이 화면은 닫으셔도 돼요.',
        textSize: '글자 크기',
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
