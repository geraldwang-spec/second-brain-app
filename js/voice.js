// 語音輸入：用瀏覽器內建的語音辨識（Web Speech API）把說的話轉成文字。
// Chrome、Edge、Safari 有；Firefox 沒有。手機上也可以用鍵盤自己的 🎤 聽寫。

const Recognition = () => (typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition)) || null;

export const speechSupported = () => !!Recognition();

export const UNSUPPORTED_MSG = '這個瀏覽器不支援語音輸入（例如 Firefox）。可以改用 Chrome、Edge 或 Safari，或用手機鍵盤上的 🎤 聽寫。';

const ERRORS = {
  'not-allowed': '麥克風被擋住了。請允許這個網站使用麥克風：電腦點網址列左邊的圖示 › 麥克風 › 允許；iPhone／iPad 到「設定 › Safari › 麥克風」改成「詢問」或「允許」，再按一次 🎤。',
  'service-not-allowed': '這台裝置不能用語音辨識。iPhone／iPad 請到「設定 › 一般 › 鍵盤」打開「啟用聽寫」，或改用鍵盤上的 🎤 聽寫。',
  'audio-capture': '找不到麥克風，請確認麥克風有接好、沒有被別的程式占用。',
  'no-speech': '沒有聽到聲音，再按一次 🎤 試試。',
  network: '語音辨識需要網路連線，請確認有連上網路再試一次。',
  'language-not-supported': '這個瀏覽器不支援中文語音辨識，可以改用鍵盤上的 🎤 聽寫。',
};

/**
 * 建立一個聽寫器。onText(finalText, interimText) 會一直收到目前為止的文字；
 * onState(listening) 在開始／結束時呼叫；onError(訊息) 在出錯時呼叫。
 */
export function createDictation({ lang = 'zh-TW', onText, onState, onError } = {}) {
  let rec = null;
  let finalText = '';
  let listening = false;

  function stop() { try { rec?.stop(); } catch { /* 已經停了 */ } }

  function start() {
    const R = Recognition();
    if (!R) { onError?.(UNSUPPORTED_MSG); return false; }
    finalText = '';
    rec = new R();
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => { listening = true; onState?.(true); };
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript;
      }
      onText?.(finalText, interim);
    };
    rec.onerror = (e) => { if (e.error !== 'aborted') onError?.(ERRORS[e.error] || `語音辨識出了問題（${e.error}），再試一次或改用鍵盤輸入。`); };
    rec.onend = () => { listening = false; rec = null; onState?.(false); };
    try { rec.start(); } catch (e) { onError?.(`語音辨識開不起來：${e.message}`); return false; }
    return true;
  }

  return { start, stop, get listening() { return listening; } };
}
