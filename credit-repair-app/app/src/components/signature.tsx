// Signature UI (07-DESIGN-DIRECTION.md): the countdown ring, the proof-of-work timeline, the letter
// on a white sheet, the mailing checklist, and the simple illustrations for empty states.

import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { fonts, radius, space, usePalette } from '@/theme/tokens';
import type { Ring, TimelineStep } from '@/lib/types';
import { Button, Checkbox, Chip, Field, Row, Stack, T } from './ui';
import { isoDaysAgo, isoToday, parseUsDate, prettyDate } from '@/lib/hooks';

/** Countdown ring: fills as time passes; navy while comfortable, amber at ≤ 7 days. Never red. */
export function ProgressRing({ ring, size = 112 }: { ring: Ring; size?: number }) {
  const p = usePalette();
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const color = ring.state === 'comfortable' ? p.navy : p.amberRing;
  const big = ring.state === 'comfortable' || ring.state === 'approaching';
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={ring.a11y} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={p.ringTrack} strokeWidth={stroke} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${c} ${c}`}
          strokeDashoffset={c * (1 - Math.max(0.02, ring.progress))}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {big ? (
        <Text style={{ fontSize: 36, fontWeight: '700', color: p.ink }}>{ring.headline}</Text>
      ) : (
        <Text style={{ fontSize: 15, fontWeight: '700', color: p.ink, textAlign: 'center', paddingHorizontal: 10 }}>{ring.headline}</Text>
      )}
    </View>
  );
}

/** Vertical proof-of-work timeline: done = filled check, current = outlined, future = light with expected date. */
export function Timeline({ steps, title }: { steps: TimelineStep[]; title?: string }) {
  const p = usePalette();
  return (
    <View accessibilityRole="list" style={{ gap: 0 }}>
      {title ? <T variant="small" tone="secondary" style={{ marginBottom: space.sm, fontWeight: '600' }}>{title}</T> : null}
      {steps.map((s, i) => {
        const last = i === steps.length - 1;
        const done = s.state === 'done';
        const current = s.state === 'current';
        return (
          <View key={s.key} style={{ flexDirection: 'row', gap: space.md }} accessible accessibilityLabel={`${s.label}${s.date ? `, ${s.date}` : ''}${done ? ', done' : current ? ', in progress' : ', upcoming'}. ${s.detail ?? ''}`}>
            <View style={{ alignItems: 'center', width: 28 }}>
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: done ? p.green : p.surface,
                  borderWidth: 2,
                  borderColor: done ? p.green : current ? p.navy : p.border,
                }}>
                {done ? <Feather name="check" size={16} color="#fff" /> : current ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: p.navy }} /> : null}
              </View>
              {!last ? <View style={{ width: 2, flex: 1, minHeight: 18, backgroundColor: done ? p.green : p.border }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: last ? 0 : space.md, gap: 2 }}>
              <Row style={{ justifyContent: 'space-between' }} wrap>
                <T variant="subheading" tone={s.state === 'upcoming' ? 'secondary' : 'ink'}>{s.label}</T>
                {s.date ? <T variant="small" tone={s.state === 'upcoming' ? 'tertiary' : 'ink'} style={{ fontWeight: '600' }}>{s.state === 'upcoming' && !done ? `expected ${s.date}` : s.date}</T> : null}
              </Row>
              {s.detail ? <T variant="small" tone="secondary">{s.detail}</T> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** The letter, rendered as a real letter on a white sheet with a subtle paper shadow. */
export function LetterSheet({ body, testID }: { body: string; testID?: string }) {
  const lines = body.replace(/\n+$/, '').split('\n');
  return (
    <View testID={testID} style={styles.sheet} accessibilityLabel="Letter preview">
      {lines.map((line, i) => {
        if (!line) return <View key={i} style={{ height: 10 }} />;
        const numbered = /^(\d+)\.\s/.test(line);
        const indented = line.startsWith('  ');
        return (
          <Text key={i} selectable style={[styles.letterText, indented && { paddingLeft: 18 }, numbered && { paddingLeft: 16, textIndent: -16 } as never]}>
            {line.trim()}
          </Text>
        );
      })}
    </View>
  );
}

/** Legal documents use the same markup as the server PDFs ("# ", "## ", "- ", "!! ", "> "). */
export function DocumentBody({ body }: { body: string }) {
  const p = usePalette();
  return (
    <View style={{ gap: space.sm }}>
      {body.split('\n').map((line, i) => {
        if (line.startsWith('# ')) return <T key={i} variant="heading" style={{ marginTop: space.md }}>{line.slice(2)}</T>;
        if (line.startsWith('## ')) return <T key={i} variant="subheading" style={{ marginTop: space.sm }}>{line.slice(3)}</T>;
        if (line.startsWith('- ')) return <Row key={i} style={{ alignItems: 'flex-start' }}><T>•</T><T style={{ flex: 1 }}>{line.slice(2)}</T></Row>;
        if (line.startsWith('!! ')) {
          return (
            <View key={i} style={{ borderWidth: 2, borderColor: p.ink, borderRadius: radius.sm, padding: space.md, marginVertical: space.sm }}>
              <Text style={{ fontSize: 19, lineHeight: 27, fontWeight: '800', color: p.ink }}>{line.slice(3)}</Text>
            </View>
          );
        }
        if (line.startsWith('> ')) return <T key={i} tone="secondary" style={{ fontStyle: 'italic' }}>{line.slice(2)}</T>;
        return <T key={i} style={{ lineHeight: 26 }}>{line}</T>;
      })}
    </View>
  );
}

/** A physical-world checklist with real checkboxes to tick while stuffing the envelope. */
export function MailingChecklist({ sections }: { sections: Array<{ title: string; items: string[] }> }) {
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  return (
    <Stack gap={space.md}>
      {sections.map((s) => (
        <View key={s.title} style={{ gap: 2 }}>
          <T variant="subheading">{s.title}</T>
          {s.items.map((item) => (
            <Checkbox key={item} label={item} checked={!!checked[item]} onChange={(v) => setChecked((c) => ({ ...c, [item]: v }))} />
          ))}
        </View>
      ))}
    </Stack>
  );
}

// Decorative images are hidden from screen readers (VoiceOver, and aria-hidden on the web).
const DECORATIVE = Platform.OS === 'web'
  ? ({ 'aria-hidden': true } as Record<string, unknown>)
  : { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' as const };

export function Illustration({ kind, size = 120 }: { kind: 'envelope' | 'calendar' | 'folder' | 'chat'; size?: number }) {
  const p = usePalette();
  const s = p.navy;
  const f = p.navySoft;
  return (
    <Svg width={size} height={size} viewBox="0 0 120 120" {...DECORATIVE}>
      <Circle cx="60" cy="60" r="56" fill={f} />
      {kind === 'envelope' && (
        <>
          <Rect x="26" y="38" width="68" height="46" rx="6" fill={p.surface} stroke={s} strokeWidth="3" />
          <Path d="M28 42 L60 66 L92 42" fill="none" stroke={s} strokeWidth="3" strokeLinejoin="round" />
        </>
      )}
      {kind === 'calendar' && (
        <>
          <Rect x="30" y="34" width="60" height="54" rx="6" fill={p.surface} stroke={s} strokeWidth="3" />
          <Path d="M30 50 H90 M44 28 V40 M76 28 V40" stroke={s} strokeWidth="3" strokeLinecap="round" />
          <Path d="M48 68 L56 76 L72 60" fill="none" stroke={p.green} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
      {kind === 'folder' && (
        <>
          <Path d="M26 44 a6 6 0 0 1 6 -6 h18 l8 8 h30 a6 6 0 0 1 6 6 v30 a6 6 0 0 1 -6 6 h-56 a6 6 0 0 1 -6 -6 z" fill={p.surface} stroke={s} strokeWidth="3" strokeLinejoin="round" />
          <Path d="M48 66 H72 M60 54 V78" stroke={s} strokeWidth="3" strokeLinecap="round" />
        </>
      )}
      {kind === 'chat' && (
        <>
          <Path d="M28 40 a8 8 0 0 1 8 -8 h48 a8 8 0 0 1 8 8 v28 a8 8 0 0 1 -8 8 h-30 l-14 12 v-12 h-4 a8 8 0 0 1 -8 -8 z" fill={p.surface} stroke={s} strokeWidth="3" strokeLinejoin="round" />
          <Path d="M44 50 H76 M44 60 H66" stroke={s} strokeWidth="3" strokeLinecap="round" />
        </>
      )}
    </Svg>
  );
}

/** Removals over time: a plain monthly bar chart from real recorded outcomes only. */
export function MonthlyBars({ data }: { data: Array<{ month: string; count: number }> }) {
  const p = usePalette();
  const max = Math.max(1, ...data.map((d) => d.count));
  const label = (m: string) => {
    const [y, mo] = m.split('-').map(Number);
    return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][mo - 1]} ${String(y).slice(2)}`;
  };
  return (
    <View accessibilityRole="list" style={{ gap: space.sm }}>
      {data.map((d) => (
        <View key={d.month} accessible accessibilityLabel={`${label(d.month)}: ${d.count} removed`} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <T variant="small" tone="secondary" style={{ width: 56 }}>{label(d.month)}</T>
          <View style={{ flex: 1, height: 22, backgroundColor: p.surfaceMuted, borderRadius: 6, overflow: 'hidden' }}>
            <View style={{ width: `${(d.count / max) * 100}%`, height: '100%', backgroundColor: p.green, borderRadius: 6 }} />
          </View>
          <T variant="small" style={{ width: 28, textAlign: 'right', fontWeight: '700' }}>{d.count}</T>
        </View>
      ))}
    </View>
  );
}

/** Date choice without a native picker: Today / Yesterday / another date typed as MM/DD/YYYY. */
export function DateChoice({ value, onChange, label, testID }: { value: string; onChange: (iso: string) => void; label: string; testID?: string }) {
  const today = isoToday();
  const yesterday = isoDaysAgo(1);
  const [other, setOther] = useState(value !== today && value !== yesterday);
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Stack gap={space.sm}>
      <T variant="small" style={{ fontWeight: '600' }}>{label}</T>
      <Row wrap>
        <Chip testID={testID ? `${testID}-today` : undefined} label="Today" selected={!other && value === today} onPress={() => { setOther(false); onChange(today); }} />
        <Chip label="Yesterday" selected={!other && value === yesterday} onPress={() => { setOther(false); onChange(yesterday); }} />
        <Chip label="Another date" selected={other} onPress={() => setOther(true)} />
      </Row>
      {other ? (
        <Field
          label="Date (MM/DD/YYYY)"
          value={typed}
          inputMode="numeric"
          placeholder="03/14/2026"
          onChangeText={(t) => {
            setTyped(t);
            const iso = parseUsDate(t);
            setErr(iso ? null : t.length >= 8 ? 'Enter a real date like 03/14/2026.' : null);
            if (iso) onChange(iso);
          }}
          error={err}
        />
      ) : null}
      <T variant="small" tone="secondary">{prettyDate(value)}</T>
    </Stack>
  );
}

const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming',
};

export function stateName(code: string | null | undefined) {
  return code ? STATE_NAMES[code] ?? code : '';
}

export function StatePicker({ value, onChange, label = 'State', testID }: { value: string | null; onChange: (code: string) => void; label?: string; testID?: string }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      <T variant="small" style={{ fontWeight: '600' }}>{label}</T>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${label}: ${value ? stateName(value) : 'not chosen'}`} onPress={() => setOpen(true)}
        style={{ minHeight: 52, borderWidth: 1.5, borderColor: p.border, borderRadius: radius.md, paddingHorizontal: space.md, flexDirection: 'row', alignItems: 'center', backgroundColor: p.surface }}>
        <T tone={value ? 'ink' : 'tertiary'} style={{ flex: 1 }}>{value ? stateName(value) : 'Choose your state'}</T>
        <Feather name="chevron-down" size={20} color={p.inkSecondary} />
      </Pressable>
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <View style={{ flex: 1, backgroundColor: p.background, paddingTop: 48 }}>
          <Row style={{ paddingHorizontal: space.lg, justifyContent: 'space-between' }}>
            <T variant="heading">Choose your state</T>
            <Button label="Close" variant="quiet" full={false} onPress={() => setOpen(false)} />
          </Row>
          <ScrollView contentContainerStyle={{ padding: space.lg, gap: 2, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
            {Object.entries(STATE_NAMES).map(([code, name]) => (
              <Pressable key={code} testID={testID ? `${testID}-${code}` : undefined} accessibilityRole="button" onPress={() => { onChange(code); setOpen(false); }}
                style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', paddingHorizontal: space.md, borderRadius: radius.sm, backgroundColor: code === value ? p.navySoft : pressed ? p.surfaceMuted : 'transparent' })}>
                <T>{name}</T>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

export function StepText({ step, of = 9 }: { step: number; of?: number }) {
  return <T variant="small" tone="secondary">Step {step} of {of}</T>;
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 4,
    paddingVertical: 28,
    paddingHorizontal: 24,
    shadowColor: '#000',
    shadowOpacity: 0.12,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#DDD8CF',
  },
  letterText: { fontFamily: fonts.letter, fontSize: 16, lineHeight: 23, color: '#111111' },
});

export { Button };
