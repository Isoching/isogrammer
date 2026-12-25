import { dictionaryTranslation, translationDirection } from './translation.js';

const ligatures = { 'ﬀ':'ff', 'ﬁ':'fi', 'ﬂ':'fl', 'ﬃ':'ffi', 'ﬄ':'ffl', 'ﬅ':'st', 'ﬆ':'st' };
const line = /\s*\r?\n\s*/g;

export function pdfText(raw) {
  // NFKC would turn subscripts and superscripts into ordinary digits.
  return raw.replace(/\r\n?/g, '\n').replace(/[ﬀ-ﬆ]/g, c => ligatures[c])
    .replace(/\u00ad[ \t]*\n?[ \t]*/g, '').replace(/[\u200b\ufeff]/g, '')
    .replace(/([A-Za-z]+)[‐-][ \t]*\n[ \t]*([a-z]+)/g, (_, a, b) =>
      dictionaryTranslation(a + b, 'en-zh') ? a + b : a + '-' + b)
    .replace(line, ' ').replace(/\s+/gu, ' ')
    .replace(/(?<=[\p{Script=Han}，。！？；、：]) +(?=[\p{Script=Han}，。！？；、：])/gu,'')
    .replace(/ +([,;:。！？、，；：])/g,'$1').trim();
}

export function pdfLookup(raw, dialect = 'en-US') {
  const text = pdfText(raw);
  if (!text) return { text, error:'未识别到文字，请重新选择。' };
  if (text.length > 4000) return { text, error:'选区过长，请选择 4,000 个字符以内的文字。' };
  const mode = translationDirection(text);
  if (!mode) return { text, error:'请选择中文或英文单词、短语或句子。' };
  return { text, mode, local: dictionaryTranslation(text, mode, dialect) };
}
