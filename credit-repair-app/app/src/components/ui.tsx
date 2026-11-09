// UI kit. One solid primary action per screen; secondary actions are outlined, never faint text
// links (Cancel included). Every control has a text label and a 48pt minimum tap target.

import Feather from '@expo/vector-icons/Feather';
import { type ReactNode, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, MAX_WIDTH, MIN_TAP, type Palette, radius, space, type, usePalette } from '@/theme/tokens';

export type IconName = keyof typeof Feather.glyphMap;

type Tone = 'ink' | 'secondary' | 'tertiary' | 'navy' | 'green' | 'amber' | 'red' | 'onNavy';

/** True for children that are only text — "a", 3, or ["Draft ", version, " for review"]. Those
 *  must sit inside <Text>: React Native crashes on bare strings inside a <View>. */
function isTextual(c: ReactNode): boolean {
  if (typeof c === 'string' || typeof c === 'number') return true;
  return Array.isArray(c) && c.length > 0 && c.every((x) => typeof x === 'string' || typeof x === 'number' || x === null || x === undefined || x === false);
}

function toneColor(p: Palette, tone: Tone) {
  return { ink: p.ink, secondary: p.inkSecondary, tertiary: p.inkTertiary, navy: p.navy, green: p.green, amber: p.amber, red: p.red, onNavy: p.onNavy }[tone];
}

export function T({
  children,
  variant = 'body',
  tone = 'ink',
  style,
  center,
  ...rest
}: {
  children: ReactNode;
  variant?: keyof typeof type;
  tone?: Tone;
  style?: StyleProp<TextStyle>;
  center?: boolean;
  numberOfLines?: number;
  selectable?: boolean;
  accessibilityRole?: 'header' | 'text' | 'link';
  nativeID?: string;
  testID?: string;
}) {
  const p = usePalette();
  return (
    <Text
      {...rest}
      accessibilityRole={rest.accessibilityRole ?? (variant === 'title' || variant === 'heading' ? 'header' : undefined)}
      style={[type[variant], { color: toneColor(p, tone), fontFamily: fonts.system }, center && { textAlign: 'center' }, style]}>
      {children}
    </Text>
  );
}

export function Screen({
  children,
  scroll = true,
  footer,
  padded = true,
  testID,
}: {
  children: ReactNode;
  scroll?: boolean;
  footer?: ReactNode;
  padded?: boolean;
  testID?: string;
}) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const inner = (
    <View style={[styles.inner, padded && { paddingHorizontal: space.lg, paddingTop: space.lg }, { paddingBottom: footer ? space.lg : insets.bottom + space.xl }]}>
      {children}
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: p.background }} testID={testID}>
      {scroll ? (
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          {inner}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{inner}</View>
      )}
      {footer ? (
        <View style={[styles.footer, { backgroundColor: p.surface, borderTopColor: p.border, paddingBottom: insets.bottom + space.md }]}>
          <View style={styles.footerInner}>{footer}</View>
        </View>
      ) : null}
    </View>
  );
}

export function Stack({ children, gap = space.md, style }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ gap }, style]}>{children}</View>;
}

export function Row({ children, gap = space.sm, style, wrap }: { children: ReactNode; gap?: number; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, wrap && { flexWrap: 'wrap' }, style]}>{children}</View>;
}

export function Card({ children, style, tone = 'surface', onPress, accessibilityLabel, testID }: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  tone?: 'surface' | 'navy' | 'green' | 'amber' | 'muted' | 'red';
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const p = usePalette();
  const bg = { surface: p.surface, navy: p.navySoft, green: p.greenSoft, amber: p.amberSoft, muted: p.surfaceMuted, red: p.redSoft }[tone];
  const base = [styles.card, { backgroundColor: bg, borderColor: p.border, shadowColor: p.shadow }, style];
  if (isTextual(children)) children = <T>{children}</T>;
  if (!onPress) return <View style={base} testID={testID}>{children}</View>;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel} testID={testID}
      style={({ pressed }) => [...base, pressed && { opacity: 0.85 }]}>
      {children}
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  disabled,
  loading,
  testID,
  accessibilityHint,
  full = true,
}: {
  label: string;
  onPress?: () => void | Promise<void>;
  variant?: 'primary' | 'secondary' | 'danger' | 'quiet';
  icon?: IconName;
  disabled?: boolean;
  loading?: boolean;
  testID?: string;
  accessibilityHint?: string;
  full?: boolean;
}) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const isBusy = loading || busy;
  const off = disabled || isBusy;
  const colors = {
    primary: { bg: p.navy, fg: p.onNavy, border: p.navy },
    secondary: { bg: p.surface, fg: p.navy, border: p.navy },
    danger: { bg: p.surface, fg: p.red, border: p.red },
    quiet: { bg: 'transparent', fg: p.navy, border: p.border },
  }[variant];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!off, busy: isBusy }}
      disabled={off}
      onPress={async () => {
        if (!onPress) return;
        const r = onPress();
        if (r && typeof (r as Promise<void>).then === 'function') {
          setBusy(true);
          try {
            await r;
          } finally {
            setBusy(false);
          }
        }
      }}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: colors.bg, borderColor: colors.border },
        full && { alignSelf: 'stretch' },
        off && { opacity: 0.5 },
        pressed && !off && { opacity: 0.8 },
      ]}>
      {isBusy ? <ActivityIndicator color={colors.fg} /> : icon ? <Feather name={icon} size={20} color={colors.fg} /> : null}
      <Text style={[type.subheading, { color: colors.fg, fontFamily: fonts.system, textAlign: 'center' }]}>{label}</Text>
    </Pressable>
  );
}

export function Field({
  label,
  hint,
  error,
  testID,
  ...input
}: TextInputProps & { label: string; hint?: string; error?: string | null; testID?: string }) {
  const p = usePalette();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      <T variant="small" tone="ink" style={{ fontWeight: '600' }}>{label}</T>
      {hint ? <T variant="small" tone="secondary">{hint}</T> : null}
      <TextInput
        testID={testID}
        accessibilityLabel={label}
        placeholderTextColor={p.inkTertiary}
        {...input}
        onFocus={(e) => {
          setFocused(true);
          input.onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          input.onBlur?.(e);
        }}
        style={[
          styles.input,
          { color: p.ink, backgroundColor: p.surface, borderColor: error ? p.red : focused ? p.navy : p.border, fontFamily: fonts.system },
          input.multiline && { minHeight: 110, textAlignVertical: 'top', paddingTop: 12 },
          input.style,
        ]}
      />
      {error ? <T variant="small" tone="red">{error}</T> : null}
    </View>
  );
}

export function Checkbox({ checked, onChange, label, description, testID, disabled }: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: string;
  testID?: string;
  disabled?: boolean;
}) {
  const p = usePalette();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => [{ flexDirection: 'row', gap: space.md, alignItems: 'flex-start', minHeight: MIN_TAP, paddingVertical: space.sm }, pressed && { opacity: 0.8 }, disabled && { opacity: 0.5 }]}>
      <View style={[styles.box, { borderColor: checked ? p.navy : p.inkTertiary, backgroundColor: checked ? p.navy : p.surface }]}>
        {checked ? <Feather name="check" size={18} color={p.onNavy} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <T>{label}</T>
        {description ? <T variant="small" tone="secondary">{description}</T> : null}
      </View>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress, testID }: { label: string; selected?: boolean; onPress?: () => void; testID?: string }) {
  const p = usePalette();
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: !!selected }}
      style={({ pressed }) => [
        styles.chip,
        { borderColor: selected ? p.navy : p.border, backgroundColor: selected ? p.navySoft : p.surface },
        pressed && { opacity: 0.8 },
      ]}>
      {selected ? <Feather name="check" size={16} color={p.navy} /> : null}
      <T variant="small" tone={selected ? 'navy' : 'ink'} style={{ fontWeight: selected ? '600' : '400' }}>{label}</T>
    </Pressable>
  );
}

export function Badge({ label, tone = 'navy', icon }: { label: string; tone?: 'navy' | 'green' | 'amber' | 'red' | 'muted'; icon?: IconName }) {
  const p = usePalette();
  const map = {
    navy: [p.navySoft, p.navy],
    green: [p.greenSoft, p.green],
    amber: [p.amberSoft, p.amber],
    red: [p.redSoft, p.red],
    muted: [p.surfaceMuted, p.inkSecondary],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]}>
      {icon ? <Feather name={icon} size={14} color={fg} /> : null}
      <Text style={[type.small, { color: fg, fontWeight: '600', fontSize: 14, fontFamily: fonts.system }]}>{label}</Text>
    </View>
  );
}

/** Amber underline + label for fields the parser was unsure about — a note, not a siren. */
export function CheckThis() {
  const p = usePalette();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: 2, borderBottomColor: p.amberRing, alignSelf: 'flex-start' }}>
      <Feather name="eye" size={14} color={p.amber} />
      <Text style={{ color: p.amber, fontWeight: '600', fontSize: 14 }}>Check this</Text>
    </View>
  );
}

export function Banner({ children, tone = 'navy', icon, title, testID }: { children?: ReactNode; tone?: 'navy' | 'green' | 'amber' | 'red' | 'muted'; icon?: IconName; title?: string; testID?: string }) {
  const p = usePalette();
  const map = { navy: [p.navySoft, p.navy], green: [p.greenSoft, p.green], amber: [p.amberSoft, p.amber], red: [p.redSoft, p.red], muted: [p.surfaceMuted, p.inkSecondary] } as const;
  const [bg, fg] = map[tone];
  return (
    <View testID={testID} style={[styles.banner, { backgroundColor: bg }]} accessibilityRole="summary">
      {icon ? <Feather name={icon} size={20} color={fg} style={{ marginTop: 2 }} /> : null}
      <View style={{ flex: 1, gap: 4 }}>
        {title ? <T variant="subheading">{title}</T> : null}
        {isTextual(children) ? <T variant="small">{children}</T> : children}
      </View>
    </View>
  );
}

export function Divider() {
  const p = usePalette();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.border, marginVertical: space.sm }} />;
}

export function ListRow({ label, detail, icon, onPress, testID, tone = 'ink' }: { label: string; detail?: string; icon?: IconName; onPress: () => void; testID?: string; tone?: 'ink' | 'red' }) {
  const p = usePalette();
  return (
    <Pressable testID={testID} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.listRow, { borderBottomColor: p.border }, pressed && { opacity: 0.7 }]}>
      {icon ? <Feather name={icon} size={20} color={tone === 'red' ? p.red : p.navy} /> : null}
      <View style={{ flex: 1 }}>
        <T tone={tone}>{label}</T>
        {detail ? <T variant="small" tone="secondary">{detail}</T> : null}
      </View>
      <Feather name="chevron-right" size={20} color={p.inkTertiary} />
    </Pressable>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  const p = usePalette();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl, backgroundColor: p.background }}>
      <ActivityIndicator color={p.navy} size="large" />
      <T tone="secondary">{label}</T>
    </View>
  );
}

export function ErrorNote({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : String(error ?? 'Something went wrong.');
  return (
    <Banner tone="red" icon="alert-circle" title="That didn’t work">
      <Stack gap={space.sm}>
        <T variant="small">{message}</T>
        {onRetry ? <Button label="Try again" variant="secondary" onPress={onRetry} /> : null}
      </Stack>
    </Banner>
  );
}

export function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <View style={{ gap: space.sm, marginTop: space.md }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <T variant="heading" style={{ flex: 1 }}>{title}</T>
        {action}
      </Row>
      {children}
    </View>
  );
}

export function Icon({ name, size = 20, tone = 'navy' }: { name: IconName; size?: number; tone?: Tone }) {
  const p = usePalette();
  return <Feather name={name} size={size} color={toneColor(p, tone)} />;
}

const styles = StyleSheet.create({
  inner: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', gap: space.md, flexGrow: 1 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space.md, paddingHorizontal: space.lg },
  footerInner: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', gap: space.sm },
  card: {
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    shadowOpacity: 0.06,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
  },
  button: {
    minHeight: MIN_TAP + 4,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  input: { minHeight: MIN_TAP + 4, borderWidth: 1.5, borderRadius: radius.md, paddingHorizontal: space.md, fontSize: 17 },
  box: { width: 26, height: 26, borderRadius: 6, borderWidth: 2, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  chip: { minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center', gap: 6 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 3, borderRadius: radius.pill, alignSelf: 'flex-start' },
  banner: { flexDirection: 'row', gap: space.md, padding: space.lg, borderRadius: radius.md },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 60, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
});

export function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Screen>
      <ErrorNote error={new Error(message)} onRetry={onRetry} />
    </Screen>
  );
}
