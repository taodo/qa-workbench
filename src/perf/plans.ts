import { isJsonMime } from '../normalize/index.js';
import { getContentType } from '../workspace/privacy.js';
import { normalizeScenario, usedVariableNames, validateScenario, variablePattern } from './scenario.js';
import type { PlanExport, Scenario } from './types.js';

function checked(input: Scenario) {
  const issues = validateScenario(input);
  if (issues.length) throw new Error(issues.map(issue => issue.message).join('\n'));
  const scenario = normalizeScenario(input);
  const used = usedVariableNames(scenario);
  const slug = scenario.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64);
  return { scenario, slug: slug || 'scenario', secrets: scenario.variables.filter(v => v.secret && used.has(v.name)).map(v => v.name) };
}

const xml = (text: string) => text.replace(/[<>&"']/g, char => ({
  '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
}[char]!));
const prop = (name: string, value: string | number | boolean, tag = 'stringProp') =>
  '<' + tag + ' name="' + name + '">' + xml(String(value)) + '</' + tag + '>';
const collection = (name: string, items: string[]) => '<collectionProp name="' + name + '">' + items.join('') + '</collectionProp>';
function node(type: string, gui: string, name: string, props: string[], children: string[] = []) {
  return '<' + type + ' guiclass="' + gui + '" testclass="' + type + '" testname="' + xml(name) +
    '" enabled="true">' + props.join('') + '</' + type + '>\n<hashTree>' + children.join('\n') + '</hashTree>\n';
}
const defaultHeader = { name: 'Content-Type', value: 'application/json' };

function headersFor(draft: Scenario['steps'][number]['draft']) {
  return draft.body !== null && !getContentType(draft.headers) && /^\s*[[{]/.test(draft.body)
    ? [...draft.headers, defaultHeader] : draft.headers;
}

function jmeterPath(path: string[]) {
  return '$' + path.map(part => /^(?:0|[1-9]\d*)$/.test(part) ? '[' + part + ']' : "['" + part + "']").join('');
}

interface PlanOptions { local?: boolean }

export function toJmx(input: Scenario, options: PlanOptions = {}): PlanExport {
  const { scenario, slug, secrets } = checked(input);
  const secretNames = new Map(secrets.map((name, index) => [name, options.local ? 'qaw.runtime.' + index : name]));
  const render = (text: string, encoded = false) => text.replace(variablePattern, (ref, name: string) => {
    const variable = secretNames.has(name) ? '${__P(' + secretNames.get(name) + ')}' : ref;
    return encoded ? '${__urlencode(' + variable + ')}' : variable;
  });
  const encode = (text: string) => text.split(/(\$\{[A-Za-z0-9_.~-]+\})/g)
    .map((piece, index) => index % 2 ? render(piece, true) : encodeURIComponent(piece)).join('');
  const steps = scenario.steps.flatMap(({ label, draft, extractions, thinkTimeMs }) => {
    const relative = draft.url.startsWith('/');
    const url = new URL(relative ? scenario.baseUrl + draft.url : draft.url);
    // Draft sanitation keeps query values as ordered pairs and strips fragments.
    const rawPath = relative ? draft.url : draft.url.replace(/^https?:\/\/[^/]+/i, '') || '/';
    const query = draft.query.map(({ name, value }) => encode(name) + '=' + encode(value)).join('&');
    const bodyTemplate = draft.body;
    const contentType = getContentType(headersFor(draft));
    const jsonNames = bodyTemplate !== null && isJsonMime(contentType)
      ? [...new Set([...bodyTemplate.matchAll(variablePattern)].map(match => match[1]))] : [];
    const bindings = new Map(jsonNames.map((name, index) => [name, 'qaw_json_value_' + index]));
    const body = bodyTemplate?.replace(variablePattern, (ref, name: string) => {
      const binding = bindings.get(name);
      return binding ? '${' + binding + '}' : render(ref, /^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType));
    });
    const args = draft.body === null ? [] : [
      '<elementProp name="" elementType="HTTPArgument">' +
      prop('HTTPArgument.always_encode', false, 'boolProp') + prop('Argument.value', body!) +
      prop('Argument.metadata', '=') + '</elementProp>',
    ];
    const children = [node('HeaderManager', 'HeaderPanel', 'HTTP headers', [
      collection('HeaderManager.headers', headersFor(draft).map(({ name, value }) =>
        '<elementProp name="" elementType="Header">' + prop('Header.name', render(name)) +
        prop('Header.value', render(value)) + '</elementProp>')),
    ])];
    for (const [name, binding] of bindings) {
      children.push(node('JSR223PreProcessor', 'TestBeanGUI', 'Escape JSON value', [
        prop('scriptLanguage', 'groovy'), prop('parameters', render('${' + name + '}')),
        prop('cacheKey', 'true'),
        prop('script', "def encoded = groovy.json.JsonOutput.toJson(Parameters)\nvars.put('" +
          binding + "', encoded.substring(1, encoded.length() - 1))"),
      ]));
    }
    // A processor per mapping avoids JMeter's semicolon-delimited multi-mapping fields.
    for (const { variable, jsonPath } of extractions) {
      children.push(node('JSONPostProcessor', 'JSONPostProcessorGui', 'Extract ' + variable, [
        prop('JSONPostProcessor.referenceNames', variable), prop('JSONPostProcessor.jsonPathExprs', jmeterPath(jsonPath)),
        prop('JSONPostProcessor.match_numbers', '1'), prop('JSONPostProcessor.defaultValues', ''),
      ]));
    }
    const sampler = node('HTTPSamplerProxy', 'HttpTestSampleGui', label, [
      '<elementProp name="HTTPsampler.Arguments" elementType="Arguments">' +
        collection('Arguments.arguments', args) + '</elementProp>',
      prop('HTTPSampler.postBodyRaw', draft.body !== null, 'boolProp'),
      prop('HTTPSampler.domain', url.hostname), prop('HTTPSampler.port', url.port),
      prop('HTTPSampler.protocol', url.protocol.slice(0, -1)),
      prop('HTTPSampler.path', render(rawPath, true) + (query ? '?' + query : '')),
      prop('HTTPSampler.method', draft.method), prop('HTTPSampler.follow_redirects', !options.local, 'boolProp'),
      prop('HTTPSampler.use_keepalive', true, 'boolProp'),
    ], children);
    if (!thinkTimeMs) return [sampler];
    return [sampler, node('TestAction', 'TestActionGui', 'Think after ' + label, [
      prop('ActionProcessor.action', 1, 'intProp'), prop('ActionProcessor.target', 0, 'intProp'),
      prop('ActionProcessor.duration', 0),
    ], [node('ConstantTimer', 'ConstantTimerGui', 'Think time', [prop('ConstantTimer.delay', thinkTimeMs)])])];
  });
  const group = node('ThreadGroup', 'ThreadGroupGui', 'Workload', [
    prop('ThreadGroup.on_sample_error', 'continue'),
    '<elementProp name="ThreadGroup.main_controller" elementType="LoopController" guiclass="LoopControlPanel" ' +
      'testclass="LoopController" testname="Loop Controller">' +
      prop('LoopController.continue_forever', true, 'boolProp') + prop('LoopController.loops', -1) + '</elementProp>',
    prop('ThreadGroup.num_threads', scenario.workload.virtualUsers), prop('ThreadGroup.ramp_time', scenario.workload.rampUpSeconds),
    prop('ThreadGroup.scheduler', true, 'boolProp'), prop('ThreadGroup.duration', scenario.workload.durationSeconds),
    prop('ThreadGroup.delay', 0),
  ], steps);
  const plan = node('TestPlan', 'TestPlanGui', scenario.name, [
    '<elementProp name="TestPlan.user_defined_variables" elementType="Arguments" guiclass="ArgumentsPanel" ' +
      'testclass="Arguments" testname="User Defined Variables">' +
      collection('Arguments.arguments', scenario.variables.filter(v => !v.secret && v.defaultValue !== undefined).map(v =>
        '<elementProp name="' + xml(v.name) + '" elementType="Argument">' +
        prop('Argument.name', v.name) + prop('Argument.value', v.defaultValue!) + prop('Argument.metadata', '=') + '</elementProp>')) +
    '</elementProp>',
  ], [group]);
  const fileName = slug + '.jmx';
  return { engine: 'jmeter', fileName, resultFormat: 'jmeter-jtl-csv', secretVariables: [...secretNames.values()],
    content: '<?xml version="1.0" encoding="UTF-8"?>\n<jmeterTestPlan version="1.2" properties="5.0" jmeter="5.6.3">\n' +
      '<hashTree>' + plan + '</hashTree>\n</jmeterTestPlan>\n',
    command: ['jmeter -n -t ' + fileName + ' -l result.jtl', ...secrets.map(name => '-J' + name + '="<value>"')].join(' '),
  };
}

const js = (item: unknown) => JSON.stringify(item);
export function toK6(input: Scenario, settings: PlanOptions = {}): PlanExport {
  const { scenario, slug, secrets } = checked(input);
  const envNames = new Map(secrets.filter(name => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name)).map(name => [name, name]));
  if (settings.local) secrets.forEach((name, index) => envNames.set(name, 'QAW_RUNTIME_' + index));
  const used = new Set(envNames.values());
  for (const name of secrets) {
    if (envNames.has(name)) continue;
    const base = 'QAW_' + name.replace(/[^A-Za-z0-9_]/g, '_');
    let alias = base;
    for (let suffix = 2; used.has(alias); suffix++) alias = base + '_' + suffix;
    used.add(alias);
    envNames.set(name, alias);
  }
  const runtimeNames = secrets.map(name => envNames.get(name)!);
  const interpolate = (text: string, encode?: 'url' | 'json') =>
    text.split(/(\$\{[A-Za-z0-9_.~-]+\})/g).flatMap((piece, index) => {
      if (!(index % 2)) return piece ? [js(piece)] : [];
      const name = piece.slice(2, -1);
      const expr = envNames.has(name) ? 'requiredSecret(' + js(envNames.get(name)) + ')' : 'String(values[' + js(name) + '] ?? "")';
      return [encode === 'url' ? 'encodeURIComponent(' + expr + ')' :
        encode === 'json' ? 'JSON.stringify(' + expr + ').slice(1, -1)' : expr];
    }).join(' + ') || '""';
  const { virtualUsers, rampUpSeconds, durationSeconds } = scenario.workload;
  const options = { ...(settings.local ? { maxRedirects: 0, discardResponseBodies: !scenario.steps.some(step =>
    step.extractions.length) } : {}), scenarios: { workload: {
    executor: 'ramping-vus', startVUs: rampUpSeconds ? 0 : virtualUsers,
    stages: [...(rampUpSeconds ? [{ duration: rampUpSeconds + 's', target: virtualUsers }] : []),
      ...(rampUpSeconds < durationSeconds ? [{ duration: durationSeconds - rampUpSeconds + 's', target: virtualUsers }] : [])],
    gracefulRampDown: '0s', gracefulStop: '0s',
  } } };
  const defaults = Object.fromEntries(scenario.variables.filter(v => !v.secret && v.defaultValue !== undefined)
    .map(v => [v.name, v.defaultValue]));
  const blocks = scenario.steps.map(({ draft, label, thinkTimeMs, extractions }) => {
    const url = draft.url.startsWith('/') ? scenario.baseUrl + draft.url : draft.url;
    const query = draft.query.map(({ name, value }) =>
      'encodeURIComponent(' + interpolate(name) + ') + "=" + encodeURIComponent(' + interpolate(value) + ')');
    const requestUrl = interpolate(url, 'url') + (query.length ? ' + "?" + [' + query.join(', ') + '].join("&")' : '');
    const headers = 'Object.fromEntries([' + headersFor(draft).map(({ name, value }) =>
      '[' + interpolate(name) + ', ' + interpolate(value) + ']').join(', ') + '])';
    const contentType = getContentType(headersFor(draft));
    const body = draft.body === null ? 'null' : interpolate(draft.body, isJsonMime(contentType) ? 'json' :
      /^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType) ? 'url' : undefined);
    const request = 'http.request(' + js(draft.method) + ', ' + requestUrl + ', ' + body +
      ', { headers: ' + headers + ', tags: { name: ' + js(label) + ' } })';
    const lines = [extractions.length ? '    const res = ' + request + ';' : '    ' + request + ';'];
    if (extractions.length) {
      lines.push('    let json;', '    try { json = res.json(); } catch { /* response has no readable JSON */ }');
      for (const { variable, jsonPath } of extractions) {
        const path = jsonPath.reduce((expr, key) => expr + '?.[' + js(key) + ']', 'json');
        lines.push('    values[' + js(variable) + '] = ' + path + ' ?? "";');
      }
    }
    if (thinkTimeMs) lines.push('    sleep(' + thinkTimeMs / 1000 + ');');
    return '  {\n' + lines.join('\n') + '\n  }';
  });
  const fileName = slug + '.k6.js';
  return { engine: 'k6', fileName, resultFormat: 'k6-csv', secretVariables: runtimeNames,
    command: ['k6 run --out csv=result.csv', ...runtimeNames.map(name => '-e ' + name + '="<value>"'), fileName].join(' '),
    content: [
      'import http from "k6/http";', 'import { sleep } from "k6";',
      'export const options = ' + js(options) + ';',
      ...(secrets.length ? ['function requiredSecret(name) {',
        '  const value = __ENV[name];',
        '  if (value === undefined) throw new Error("Missing environment variable: " + name);',
        '  return value;', '}', 'export function setup() { ' + js(runtimeNames) + '.forEach(requiredSecret); }'] : []),
      'export default function () {', '  const values = Object.assign(Object.create(null), Object.fromEntries(' +
        js(Object.entries(defaults)) + '));', ...blocks, '}', '',
    ].join('\n'),
  };
}
