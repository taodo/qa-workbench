import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import type { FieldShape, FieldType, NetworkEvent } from '../shared/events.js';
import { captureFields, makeMatcher } from '../profiles/index.js';
import type { Matcher, Path, Profile, Relation, Rule } from '../profiles/index.js';
import { evaluateSession } from '../rules/index.js';
import { describeRule } from '../report/index.js';
import type { CaptureEvent } from '../shared/events.js';

const ICON = { PASS: '✓', FAIL: '✗', INCONCLUSIVE: '?' } as const;
const types: FieldType[] = ['array', 'object', 'string', 'number', 'boolean', 'null'];
const pathKey = (path: Path) => JSON.stringify(path);
const pathLabel = (path: Path) => path.length ? path.join('.') : '(root)';
const shapeOf = (event?: NetworkEvent) => event?.body.status === 'read' ? event.body.json?.shape ?? [] : [];
const matcherOf = ({ host, method, route }: Matcher): Matcher => ({ host, method, route });
export const fromSample = (sample: NetworkEvent): Profile => ({
  id: crypto.randomUUID(), name: '', matcher: matcherOf(sample), fields: [], rules: [],
});

function PathSelect({ label, paths, name }: { label: string; paths: Path[]; name: string }) {
  return <label>{label}<select aria-label={label} name={name} required defaultValue="">
    <option value="" disabled>Select a field</option>
    {paths.map(path => <option key={pathKey(path)} value={pathKey(path)}>{pathLabel(path)}</option>)}
  </select></label>;
}

function MatcherInputs({ matcher, prefix = '' }: { matcher: Matcher; prefix?: string }) {
  return <>
    <label>{prefix}Host<input name={prefix + 'host'} defaultValue={matcher.host} required /></label>
    <label>{prefix}Method<input name={prefix + 'method'} defaultValue={matcher.method} required /></label>
    <label>{prefix}Route<input name={prefix + 'route'} defaultValue={matcher.route} required /></label>
  </>;
}

function AddRule({ profile, samples, onAdd }: {
  profile: Profile; samples: NetworkEvent[]; onAdd: (rule: Rule) => void;
}) {
  const [kind, setKind] = useState<Rule['kind']>('required');
  const [counterpart, setCounterpart] = useState('');
  const [error, setError] = useState('');
  const sample = samples.find(event => event.id === counterpart);
  const otherPaths = [...new Map([
    ...profile.fields, ...shapeOf(sample).map(field => field.path),
  ].map(path => [pathKey(path), path])).values()];

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    const path = (name: string): Path => JSON.parse(text(name));
    const id = crypto.randomUUID();
    try {
      let rule: Rule;
      switch (kind) {
        case 'status': {
          const values = text('statuses').split(',').map(Number);
          if (values.some(value => !Number.isInteger(value) || value < 100 || value > 599)) {
            throw new Error('Enter HTTP statuses from 100 to 599, separated by commas.');
          }
          rule = { id, kind, values };
          break;
        }
        case 'duration':
          rule = { id, kind, maxMs: Number(text('maxMs')) };
          break;
        case 'required':
          rule = { id, kind, path: path('field') };
          break;
        case 'type':
          rule = { id, kind, path: path('field'), type: text('type') as FieldType };
          break;
        case 'compare':
          rule = { id, kind, counterpart: makeMatcher(text('Counterpart host'),
            text('Counterpart method'), text('Counterpart route')), link: path('link'),
          counterpartLink: path('counterpartLink'), value: path('value'),
          counterpartValue: path('counterpartValue'), relation: text('relation') as Relation };
          break;
      }
      onAdd(rule);
      setError('');
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  return <form className="profile-form" onSubmit={submit} aria-label="Add assertion">
    <label>Assertion<select aria-label="Assertion" value={kind} onChange={event => setKind(event.target.value as Rule['kind'])}>
      <option value="required">Required field</option><option value="type">Field type</option>
      <option value="status">HTTP status</option><option value="duration">Maximum duration</option>
      <option value="compare">Compare requests</option>
    </select></label>
    {(kind === 'required' || kind === 'type') && <PathSelect name="field" label="Assertion field" paths={profile.fields} />}
    {kind === 'type' && <label>Expected type<select name="type">{types.map(type =>
      <option key={type}>{type}</option>)}</select></label>}
    {kind === 'status' && <label>Expected statuses<input name="statuses" required placeholder="200, 201" /></label>}
    {kind === 'duration' && <label>Maximum milliseconds<input name="maxMs" type="number" min="0" step="any" required /></label>}
    {kind === 'compare' && <>
      <label>Counterpart sample<select value={counterpart} onChange={event => setCounterpart(event.target.value)}>
        <option value="">Enter matcher</option>
        {samples.map(event => <option key={event.id} value={event.id}>{event.method} {event.route}</option>)}
      </select></label>
      <MatcherInputs key={counterpart} prefix="Counterpart " matcher={sample ? matcherOf(sample) : profile.matcher} />
      <PathSelect name="link" label="Link field" paths={profile.fields} />
      <PathSelect name="counterpartLink" label="Counterpart link field" paths={otherPaths} />
      <PathSelect name="value" label="Value field" paths={profile.fields} />
      <PathSelect name="counterpartValue" label="Counterpart value field" paths={otherPaths} />
      <label>Relation<select name="relation">
        <option value="eq">Equal</option><option value="ne">Not equal</option>
        <option value="lt">Less than</option><option value="lte">At most</option>
        <option value="gt">Greater than</option><option value="gte">At least</option>
      </select></label>
    </>}
    <button type="submit">Add assertion</button>
    {error && <p role="alert" className="error">{error}</p>}
  </form>;
}

export function ProfileEditor({ initial, sample, samples, save, cancel }: {
  initial: Profile; sample?: NetworkEvent; samples: NetworkEvent[];
  save: (profile: Profile) => Promise<void>; cancel: () => void;
}) {
  const [profile, setProfile] = useState(initial);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const available = new Map<string, Omit<FieldShape, 'type'> & { type?: FieldType }>();
  for (const path of captureFields(profile)) available.set(pathKey(path), { path });
  for (const field of shapeOf(sample)) available.set(pathKey(field.path), field);
  const selectPath = (path: Path, selected: boolean) => {
    const fields = profile.fields.filter(existing => pathKey(existing) !== pathKey(path));
    setProfile({ ...profile, fields: selected ? [...fields, path] : fields });
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '').trim();
    try {
      const name = text('name');
      if (!name || !profile.rules.length) throw new Error('Enter a name and add at least one assertion.');
      setSaving(true);
      await save({ ...profile, name, matcher: makeMatcher(text('host'), text('method'), text('route')) });
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return <section className="profile-editor" aria-label="Profile editor">
    <h2>Map fields and edit assertions</h2>
    <form className="profile-form" id="save-profile" onSubmit={submit}>
      <label>Profile name<input name="name" defaultValue={initial.name} required /></label>
      <MatcherInputs matcher={initial.matcher} />
      <fieldset><legend>Response fields</legend>
        {[...available.values()].map(field => <label className="field-choice" key={pathKey(field.path)}>
          <input type="checkbox" checked={profile.fields.some(path => pathKey(path) === pathKey(field.path))}
            onChange={event => selectPath(field.path, event.target.checked)} />
          <span>{pathLabel(field.path)}{field.type ? ` (${field.type})` : ''}</span>
        </label>)}
        {!available.size && <p className="hint">Pick a request with readable JSON from the timeline to see its fields.</p>}
      </fieldset>
    </form>
    <AddRule profile={profile} samples={samples} onAdd={rule =>
      setProfile(current => ({ ...current, rules: [...current.rules, rule] }))} />
    <ul className="assertions">{profile.rules.map(rule => <li key={rule.id}>
      {describeRule(rule)} <button type="button" aria-label={`Remove ${describeRule(rule)}`}
        onClick={() => setProfile({ ...profile, rules: profile.rules.filter(item => item.id !== rule.id) })}>Remove</button>
    </li>)}</ul>
    <div className="actions">
      <button className="primary" type="submit" form="save-profile" disabled={saving}>Save profile</button>
      <button type="button" onClick={cancel}>Cancel profile edit</button>
    </div>
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

export function VerdictList({ events, profile }: { events: CaptureEvent[]; profile: Profile }) {
  const { checked, skipped } = useMemo(() => evaluateSession(events, profile), [events, profile]);
  const tally = { PASS: 0, FAIL: 0, INCONCLUSIVE: 0 };
  for (const row of checked) for (const result of row.verdicts) tally[result.verdict]++;
  const failed = checked.filter(row => row.verdicts.some(result => result.verdict === 'FAIL')).length;
  return <details className="summary verdicts" open>
    <summary><strong>{profile.name}</strong> · <span data-testid="checked">{checked.length} checked</span> ·{' '}
      <span data-testid="failed">{failed} FAIL</span> · <span data-testid="skipped">{skipped} skipped</span>
      <span className="vl-counts" data-testid="verdict-counts"> (verdicts: ✓ PASS {tally.PASS} · ✗ FAIL {tally.FAIL} · ? INCONCLUSIVE {tally.INCONCLUSIVE})</span></summary>
    <ol>{checked.map(({ event, verdicts }) => <li key={event.id} data-request={event.id}>
      <span className="mono wrap">{event.method} {event.route} · {event.requestId}</span>
      <ul>{verdicts.map(result => <li key={result.ruleId} data-verdict={result.verdict}>
        <strong className={`badge v-${result.verdict}`}><span aria-hidden="true">{ICON[result.verdict]}</span> {result.verdict}</strong> · {result.reason}<br />
        Expected <code>{JSON.stringify(result.expected)}</code> · Actual <code>{JSON.stringify(result.actual)}</code>
      </li>)}</ul>
    </li>)}</ol>
  </details>;
}
