import assert from 'node:assert/strict';
import test from 'node:test';
import { editPassage } from '../src/passage-edit.js';
import { checkedTranslation, translateDocument, translationRoute } from '../src/translate.js';
import { dictionaryTranslation, translationDirection, translationGlossary } from '../public/translation.js';
import { translationTerms } from '../public/translation-terms.js';

const translate = (text, options = {}) => editPassage({
  text, mode: translationDirection(text), depth: 'smart', quick: true, reportRoute: true,
  preferences: { dialect: 'en-GB' }, ...options
});

test('all offline headwords work in both directions, preferring the first entry for a shared Chinese form', () => {
  assert.ok(translationTerms.length >= 800);
  const primary = new Map();
  for (const [en, zh, aliases, synonyms] of translationTerms) {
    for (const term of [zh, ...(synonyms?.split(',') ?? [])]) {
      if (!primary.has(term)) primary.set(term, en);
      assert.equal(dictionaryTranslation(term, 'zh-en'), primary.get(term), term);
    }
    for (const term of [en, ...(aliases?.split(',') ?? [])]) {
      assert.equal(dictionaryTranslation(term, 'en-zh'), zh, term);
    }
    assert.equal(translationDirection(en), 'en-zh');
    assert.equal(translationDirection(zh), 'zh-en');
  }
});

test('common scientific terms are instant and exact at any editing depth', async () => {
  for (const depth of ['quick', 'smart', 'deep']) {
    for (const [source, expected] of [
      ['选择性', 'selectivity'], ['吸附', 'adsorption'], ['吸收', 'absorption'], ['吸光度', 'absorbance'],
      ['孔隙率', 'porosity'], ['孔隙度', 'porosity'], ['Mass  transfer', '传质'], ['Permeance', '渗透系数'],
      ['permeability', '渗透率'], ['界面聚合', 'interfacial polymerisation'], ['water flux,', '水通量，'],
      ['hydrodynamic boundary layer', '流体动力边界层'], ['SEM', '扫描电子显微术']
    ]) {
      const result = await translate(source, { depth, context: { before: 'Results.' }, respond: assert.fail, fastRespond: assert.fail });
      assert.deepEqual(result.options, [expected]);
      assert.equal(result.route, 'local');
    }
  }
  assert.equal(dictionaryTranslation('界面聚合', 'zh-en', 'en-US'), 'interfacial polymerization');
  assert.equal(dictionaryTranslation('孔径', 'zh-en', 'en-GB'), 'pore size');
  assert.equal(dictionaryTranslation('粒径分布', 'zh-en', 'en-GB'), 'particle size distribution');
  assert.equal(dictionaryTranslation('浓差极化', 'zh-en', 'en-GB'), 'concentration polarisation');
  assert.equal(dictionaryTranslation('吸附能力', 'zh-en'), 'adsorption capacity');
  assert.equal(dictionaryTranslation('吸附能', 'zh-en'), 'adsorption energy');
});

test('selection direction skips measurements, isolated formulae and unrelated scripts', () => {
  for (const value of ['   ', '25 °C', '2 bar', 'CO₂', 'H2O', 'NO', 'Fig. S3', '3.5%', '膜の研究', 'привет', '한국어']) {
    assert.equal(translationDirection(value), null, value);
  }
  assert.equal(translationDirection('在 25 °C 和 2 bar 下测定 CO₂ 通量。'), 'zh-en');
  assert.equal(translationDirection('We measured the CO₂ flux.'), 'en-zh');
  assert.equal(translationDirection('POLARIZATION'), 'en-zh');
  assert.equal(dictionaryTranslation('tea', 'en-zh'), undefined);
});

test('glossary keeps the longest phrase in each span', () => {
  assert.deepEqual(translationGlossary('测定吸附能力', 'zh-en').slice(-1), ['吸附能力 → adsorption capacity']);
  assert.deepEqual(translationGlossary('water flux and mass transfer coefficient', 'en-zh'),
    ['water flux → 水通量', 'mass transfer coefficient → 传质系数']);
  assert.deepEqual(translationGlossary('吸附容量与水通量', 'zh-en'), ['吸附容量 → adsorption capacity', '水通量 → water flux']);
});

test('preserves wetting, negative findings and the distinction between measured values and conditions in both directions', () => {
  for (const [en, zh] of [
    ['a hydrophilic membrane', '疏水膜'], ['hydrophobic boundary layer', '亲水的边界层'],
    ['The flux changed.', '通量不变。'], ['The flux differed significantly.', '通量无显著差异。'],
    ['We measured the flux to be 25 °C.', '我们在 25 °C 下测量了通量。']
  ]) {
    assert.equal(checkedTranslation(en, zh, 'en-zh'), undefined, en);
    assert.equal(checkedTranslation(zh, en, 'zh-en'), undefined, zh);
  }
  for (const [en, zh] of [
    ['The flux remained unchanged.', '通量保持不变。'], ['There was no significant difference.', '无显著差异。'],
    ['The membrane was hydrophobic.', '该膜具有疏水性。']
  ]) {
    assert.equal(checkedTranslation(en, zh, 'en-zh'), zh);
    assert.equal(checkedTranslation(zh, en, 'zh-en'), en);
  }
});

test('Compose translates in either direction and checks every part of long text before returning it', async () => {
  assert.equal(await translateDocument({ text: '吸附', respond: assert.fail }), 'adsorption');
  assert.equal(await translateDocument({ text: 'absorption', respond: assert.fail }), '吸收');
  await assert.rejects(translateDocument({ text: '25 °C', respond: assert.fail }), /Chinese or English/);
  const sentence = 'We measured the flux.';
  const translated = '我们测定了通量。';
  const original = (sentence + '\n').repeat(190);
  let audited = 0;
  let rejectLaterChunks = true;
  const respond = async ({ input }) => {
    const { passage, candidates } = JSON.parse(input);
    if (candidates) {
      audited++;
      return JSON.stringify({ equivalent: [!rejectLaterChunks || audited === 1] });
    }
    return JSON.stringify({ options: [passage.replaceAll(sentence, translated)] });
  };
  await assert.rejects(translateDocument({ text: original, respond }), /No reliable translation/);
  assert.ok(audited > 1);
  rejectLaterChunks = false;
  assert.equal(await translateDocument({ text: original, respond }), original.replaceAll(sentence, translated));
});

test('short selections ignore rewrite depth, style and nearby text, while complex claims receive a separate check', async () => {
  for (const depth of ['quick', 'smart', 'deep']) {
    const result = await translate('interfacial adhesion', { depth, context: { before: 'Private sentence.' },
      preferences: { style: 'Do not send this.', dictionary: ['private word'] }, respond: assert.fail, fastRespond: async payload => {
        assert.doesNotMatch(JSON.stringify(payload), /private|Do not send/i);
        return '界面黏附';
      } });
    assert.equal(result.route, 'fast');
    assert.deepEqual(result.options, ['界面黏附']);
  }
  assert.equal(translationRoute('We measured the flux at 25 °C.', 'en-zh'), 'fast');
  assert.equal(translationRoute('The permeability may be lower than expected.', 'en-zh'), 'main');
  assert.equal(translationRoute('通量没有增加。', 'zh-en'), 'main');
  let audits = 0;
  const result = await translate('Flux decreased by 20%.', {
    depth: 'quick', fastRespond: assert.fail, respond: async payload => {
      const { candidates } = JSON.parse(payload.input);
      if (!candidates) return JSON.stringify({ options: ['通量增加了20%。', '通量下降了20%。'] });
      audits++;
      assert.deepEqual(candidates, ['通量下降了20%。']);
      return JSON.stringify({ equivalent: [true] });
    }
  });
  assert.equal(audits, 1);
  assert.equal(result.route, 'main');
  assert.deepEqual(result.options, ['通量下降了20%。']);
});

test('rejects model control text, fragments, wrong languages, terminology drift, false certainty and altered values', () => {
  for (const [source, output] of [
    ['选择性', 'Selective /no_translation'], ['材料', 'Translation: material'], ['材料', '材料 material'],
    ['表面性质', '<think>test</think> Surface properties'], ['孔隙率', 'N/A'], ['solution', '无法翻译'],
    ['absorption', '吸附'], ['吸附', 'Adsorbance'], ['The ions were adsorbed.', '这些离子被吸收。'],
    ['The flux may decrease.', '通量下降。'], ['We measured water flux at 25 °C.', '我们在 35 °C 下测量了水通量。'],
    ['We did not measure the flux.', '我们测量了通量。'], ['hydrophobic boundary layer', '边界层'],
    ['thermal membrane properties', '膜'], ['新型复合膜', 'composite membrane'],
    ['We compared the membranes.', 'Nous avons comparé les membranes.']
  ]) assert.equal(checkedTranslation(source, output, translationDirection(source)), undefined, source);
  assert.equal(checkedTranslation('the boundary layer', '边界层', 'en-zh'), '边界层');
  assert.equal(checkedTranslation('selective adsorption', '选择性吸附', 'en-zh'), '选择性吸附');
  assert.equal(checkedTranslation('选择性', 'Selective', 'zh-en'), undefined);
});

test('failed fast translations retry then use the main model, and cancelled requests never trigger fallback', async () => {
  let attempts = 0;
  const result = await translate('材料界面', {
    fastRespond: async () => { attempts++; return 'Interface /no_translation'; },
    respond: async () => JSON.stringify({ options: ['material interface'] })
  });
  assert.equal(attempts, 2);
  assert.equal(result.route, 'main');
  assert.deepEqual(result.options, ['material interface']);
  const controller = new AbortController();
  await assert.rejects(translate('material interface', { signal: controller.signal, respond: assert.fail,
    fastRespond: async () => { controller.abort(); throw new Error('aborted'); } }), { name: 'AbortError' });
});
