/** The few pieces every screen is made of. Nothing smaller than 15, nothing to tap under 48. */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, Pressable, ScrollView, Text, TextInput, View, type TextStyle, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { useColors, type Colors } from "./theme";

const PATHS = {
  home: "M4 11.5 12 4.5l8 7M6.5 9.8V19.5h11V9.8M10 19.5v-5.5h4v5.5",
  people: "M9.5 11.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM3.5 19c.4-3 2.7-4.8 6-4.8s5.6 1.8 6 4.8M15.5 5.4a3 3 0 0 1 0 5.8M17.5 14.6c1.7.7 2.8 2.2 3 4.4",
  pin: "M12 20.5c4-4.3 6.3-7.500 6.3-10.500a6.3 6.3 0 0 0-12.600 0c0 3 2.300 6.200 6.300 10.500ZM12 12.300a2.300 2.300 0 1 0 0-4.600 2.300 2.300 0 0 0 0 4.600Z",
  person: "M12 11.500a3.700 3.700 0 1 0 0-7.400 3.700 3.700 0 0 0 0 7.400ZM4.800 19.800c.6-3.500 3.400-5.500 7.200-5.500s6.600 2 7.200 5.500",
  next: "M9.500 6l6 6-6 6",
  back: "M14.500 6l-6 6 6 6",
  plus: "M12 5.500v13M5.500 12h13",
  check: "M5.500 12.500l4.300 4.300 8.700-9.300",
  phone: "M7.500 4.500h2.300l1.500 4-2 1.500a10 10 0 0 0 4.700 4.700l1.500-2 4 1.500v2.300a2 2 0 0 1-2.200 2A14.500 14.500 0 0 1 5.500 6.700a2 2 0 0 1 2-2.200Z",
  search: "M11 17.500a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.800 15.800 20 20",
  clock: "M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM12 7.500V12l3 2",
  warn: "M12 4.500 20.500 19h-17L12 4.500ZM12 10v4M12 16.500v.2",
  erase: "M8.500 6H20v12H8.500L3.500 12l5-6ZM11.500 9.500l5 5M16.500 9.500l-5 5",
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color?: string }) {
  const c = useColors();
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={PATHS[name]} stroke={color ?? c.ink} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

const SIZES = {
  title: { fontSize: 30, lineHeight: 36, fontWeight: "800", letterSpacing: -0.5 },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: "700" },
  strong: { fontSize: 17, lineHeight: 24, fontWeight: "700" },
  body: { fontSize: 17, lineHeight: 25, fontWeight: "400" },
  small: { fontSize: 15, lineHeight: 21, fontWeight: "400" },
  code: { fontSize: 19, lineHeight: 25, fontWeight: "700", letterSpacing: 0.6 },
} satisfies Record<string, TextStyle>;

export function T({
  kind = "body", color, style, children, ...rest
}: { kind?: keyof typeof SIZES; color?: string; style?: TextStyle; children: ReactNode; role?: "heading" | "alert" | "status" }) {
  const c = useColors();
  const role = rest.role ?? (kind === "title" || kind === "heading" ? "heading" : undefined);
  return <Text role={role} style={[SIZES[kind], { color: color ?? c.ink }, style]}>{children}</Text>;
}

export function Button({
  label, onPress, icon, kind = "main", disabled, busy, style,
}: {
  label: string; onPress: () => void; icon?: IconName; kind?: "main" | "quiet" | "white"; disabled?: boolean; busy?: boolean; style?: ViewStyle;
}) {
  const c = useColors();
  const [back, front] = { main: [c.accent, c.onAccent], quiet: [c.accentSoft, c.accent], white: ["#ffffff", "#8d1c15"] }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        { minHeight: 56, borderRadius: 28, paddingHorizontal: 24, flexDirection: "row", gap: 10, alignItems: "center", justifyContent: "center", backgroundColor: back, opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] },
        style,
      ]}
    >
      {busy ? <ActivityIndicator color={front} /> : icon && <Icon name={icon} color={front} />}
      <T kind="strong" color={front} style={{ fontSize: 18, flexShrink: 1, textAlign: "center" }}>{label}</T>
    </Pressable>
  );
}

export function Card({ children, onPress, tone, label }: { children: ReactNode; onPress?: () => void; tone?: "urgent"; label?: string }) {
  const c = useColors();
  const style: ViewStyle = {
    borderRadius: 20, padding: 18, gap: 4,
    backgroundColor: tone ? c.urgentSoft : c.card,
    borderLeftWidth: tone ? 6 : 0, borderLeftColor: c.urgentFill,
  };
  if (!onPress) return <View style={style}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={({ pressed }) => [style, { opacity: pressed ? 0.75 : 1 }]}>
      {children}
    </Pressable>
  );
}

export function Pill({ tone, children }: { tone: "ok" | "warn" | "urgent" | "quiet"; children: string }) {
  const c = useColors();
  const [back, front] = { ok: [c.okSoft, c.ok], warn: [c.warnSoft, c.warn], urgent: [c.urgentSoft, c.urgent], quiet: [c.accentSoft, c.accent] }[tone];
  return (
    <View style={{ alignSelf: "flex-start", backgroundColor: back, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 }}>
      <T kind="small" color={front} style={{ fontWeight: "700" }}>{children}</T>
    </View>
  );
}

export function Notice({ icon = "warn", children, action }: { icon?: IconName; children: ReactNode; action?: ReactNode }) {
  const c = useColors();
  return (
    <View role="alert" style={{ borderRadius: 20, padding: 16, gap: 12, backgroundColor: c.warnSoft }}>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Icon name={icon} color={c.warn} />
        <T style={{ flex: 1 }}>{children}</T>
      </View>
      {action}
    </View>
  );
}

/** One choice from a few. */
export function Choices<K extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [K, string])[]; value: K | null; onChange: (key: K) => void }) {
  const c = useColors();
  return (
    <View style={{ gap: 10 }}>
      <T kind="heading">{label}</T>
      <View role="radiogroup" aria-label={label} style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map(([key, name]) => {
          const on = key === value;
          return (
            <Pressable
              key={key}
              accessibilityRole="radio"
              accessibilityLabel={name}
              accessibilityState={{ checked: on, selected: on }}
              aria-checked={on}
              onPress={() => onChange(key)}
              style={{ minHeight: 50, justifyContent: "center", paddingHorizontal: 18, borderRadius: 25, borderWidth: 2, borderColor: on ? c.accent : c.line, backgroundColor: on ? c.accentSoft : c.card }}
            >
              <T kind={on ? "strong" : "body"} color={on ? c.accent : c.ink}>{name}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Field({ label, error, ...input }: { label: string; error?: string } & React.ComponentProps<typeof TextInput>) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      <T kind="strong">{label}</T>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.soft}
        {...input}
        style={[{ minHeight: 54, borderRadius: 16, borderWidth: 1.5, borderColor: error ? c.warn : c.line, backgroundColor: c.card, color: c.ink, paddingHorizontal: 16, paddingVertical: 12, fontSize: 18 }, input.style]}
      />
      {error && <T role="alert" color={c.warn}>{error}</T>}
    </View>
  );
}

/** A page with a title. A page that has onBack covers the tabs. */
export function Page({ title, onBack, footer, refresh, children }: { title: string; onBack?: () => void; footer?: ReactNode; refresh?: React.ComponentProps<typeof ScrollView>["refreshControl"]; children: ReactNode }) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.paper, paddingTop: onBack ? edge.top : 0 }}>
      {onBack && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, minHeight: 60 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={onBack} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
            <Icon name="back" />
          </Pressable>
          <T kind="heading" style={{ flex: 1 }}>{title}</T>
        </View>
      )}
      <ScrollView
        refreshControl={refresh}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 18, paddingTop: onBack ? 6 : 18, gap: 14, paddingBottom: 32, width: "100%", maxWidth: 640, alignSelf: "center" }}
      >
        {!onBack && <T kind="title">{title}</T>}
        {children}
      </ScrollView>
      {footer && (
        <View style={{ padding: 14, paddingBottom: 14 + (onBack ? edge.bottom : 0), backgroundColor: c.card, borderTopWidth: 1, borderTopColor: c.line, gap: 8 }}>{footer}</View>
      )}
    </View>
  );
}

export function Row({ label, value }: { label: string; value: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 8 }}>
      <T color={c.soft}>{label}</T>
      <T kind="strong" style={{ flexShrink: 1, textAlign: "right" }}>{value}</T>
    </View>
  );
}

/** Says one thing for a moment. */
export function Toast({ text }: { text: string }) {
  const c = useColors();
  const edge = useSafeAreaInsets();
  const show = useRef(new Animated.Value(0)).current;
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (text) setShown(text);
    Animated.timing(show, { toValue: text ? 1 : 0, duration: 180, useNativeDriver: true }).start();
  }, [text, show]);
  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: "absolute", left: 18, right: 18, bottom: 92 + edge.bottom, opacity: show, alignItems: "center" }}
    >
      {text !== "" && (
        <View role="status" accessibilityLiveRegion="polite" style={{ flexDirection: "row", gap: 10, backgroundColor: c.ink, borderRadius: 18, paddingHorizontal: 18, paddingVertical: 14 }}>
          <Icon name="check" color={c.card} />
          <T kind="strong" color={c.card} style={{ flexShrink: 1 }}>{shown}</T>
        </View>
      )}
    </Animated.View>
  );
}

export type { Colors };
