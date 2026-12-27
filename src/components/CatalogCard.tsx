import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { Product } from "../domain/types";
import { displayCode, missingFields } from "../domain/catalog";
import { photoUri } from "../services/files";
import { useMemo } from "react";
import type { PaletteColors } from "./Theme";
import { useUi } from "./ui";

export function CatalogCard({
  product,
  selected,
  selecting,
  width,
  onOpen,
  onLongPress,
  onShare,
}: {
  product: Product;
  selected: boolean;
  selecting: boolean;
  width: number;
  onOpen: () => void;
  onLongPress: () => void;
  onShare: () => void;
}) {
  const { colors } = useUi();
  const card = useMemo(() => makeCard(colors), [colors]);
  const hasStock =
    product.availabilityKnown && product.availableSizes.length > 0;
  const incomplete = missingFields(product).length > 0;
  const status = !product.availabilityKnown
    ? "Por revisar"
    : !hasStock
      ? "Sin stock"
      : incomplete
        ? "Completar"
        : "Disponible";
  const statusColor =
    !hasStock && product.availabilityKnown
      ? colors.muted
      : incomplete
        ? "#8A4B08"
        : colors.accent;
  return (
    <View style={[card.surface, { width }]}>
      <View
        className="overflow-hidden rounded-3xl border bg-white"
        style={[
          {
            borderColor: selected ? colors.accent : colors.border,
            borderWidth: selected ? 2 : 1,
          },
        ]}
      >
        <Pressable
          onPress={onOpen}
          onLongPress={selecting ? undefined : onLongPress}
          accessibilityRole={selecting ? "checkbox" : "button"}
          accessibilityState={selecting ? { checked: selected } : undefined}
          accessibilityLabel={selecting ? `Seleccionar modelo ${product.code}` : `Ver ficha ${product.brand ?? ""} ${product.code}`}
          accessibilityHint={selecting ? product.brand ?? undefined : "Mantén pulsado para seleccionar varios productos"}
          accessibilityActions={selecting ? undefined : [{ name: "select", label: "Seleccionar producto" }]}
          onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === "select") onLongPress(); }}
          style={({ pressed }) => ({ opacity: pressed ? 0.88 : 1, transform: [{ scale: pressed ? 0.985 : 1 }] })}
        >
          <View className="relative aspect-square items-center justify-center overflow-hidden" style={{ backgroundColor: colors.tint }}>
            <View pointerEvents="none" className="absolute -bottom-10 -left-10 h-32 w-32 rotate-12 rounded-[28px] bg-white/35" />
            {product.photoPath ? (
              <Image
                source={{
                  uri: photoUri(product.thumbnailPath ?? product.photoPath)!,
                }}
                resizeMode="cover"
                className="h-full w-full"
                accessibilityLabel={`Foto del modelo ${product.code}`}
              />
            ) : (
              <Text style={card.placeholder}>Foto pendiente</Text>
            )}
            {!!product.extraPhotoPaths?.length && (
              <Text style={card.photoCount}>+{product.extraPhotoPaths.length} fotos</Text>
            )}
          </View>
          <View className="gap-1 px-3 pt-3">
            <Text className="text-[15px] font-extrabold tracking-tight" style={{ color: colors.ink }} numberOfLines={1}>
              {product.brand ?? "Marca pendiente"}
            </Text>
            <View className="flex-row items-center justify-between gap-1">
              <Text style={card.code} numberOfLines={1}>{displayCode(product)}</Text>
              <Text className="shrink rounded-full px-1.5 text-[10px] font-bold" style={{ backgroundColor: colors.tint }} numberOfLines={1}>
                <Text style={{ color: statusColor }}>{status}</Text>
              </Text>
            </View>
            <Text style={card.sizes} numberOfLines={2}>
              {!product.availabilityKnown
                ? "Tallas por confirmar"
                : product.availableSizes.length
                  ? `${product.sizeUnit === "cm" ? "Plantilla" : "Tallas"} ${product.availableSizes.join(" · ")}${product.sizeUnit === "cm" ? " cm" : ""}`
                  : "Sin tallas disponibles"}
            </Text>
          </View>
          {selecting && (
            <View pointerEvents="none" style={card.selectTarget} accessible={false}>
              <View style={[card.checkbox, {
                backgroundColor: selected ? colors.accent : "white",
                borderColor: selected ? colors.accent : colors.border,
              }]}>
                <Text style={{ color: "white", fontWeight: "700", fontSize: 14 }}>
                  {selected ? "✓" : ""}
                </Text>
              </View>
            </View>
          )}
          <View style={[card.priceRow, !selecting && card.withShare]}>
            <Text style={card.price} numberOfLines={1}>
              {product.priceCents === null ? "Sin precio" : `$${(product.priceCents / 100).toFixed(2)}`}
              {product.priceCents !== null && <Text style={card.currency}> USD</Text>}
            </Text>
          </View>
        </Pressable>
        {!selecting && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Compartir modelo ${product.code}`}
            onPress={onShare} style={card.share} android_ripple={{ color: colors.tint }}>
            <Text className="rounded-full px-2 py-1.5 text-[10px] font-bold" style={{ backgroundColor: colors.tint, color: colors.accent }}>
              Compartir
            </Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const makeCard = (colors: PaletteColors) => StyleSheet.create({
  surface: {
    borderRadius: 24,
    backgroundColor: "white",
    elevation: 4,
    shadowColor: colors.ink,
    shadowOpacity: 0.16,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 5 },
  },
  placeholder: { color: colors.muted, fontSize: 12 },
  code: { fontSize: 12, color: colors.muted, fontWeight: "600", flexShrink: 1 },
  sizes: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  priceRow: { minHeight: 48, justifyContent: "center", paddingHorizontal: 12 },
  withShare: { paddingRight: 82 },
  share: { position: "absolute", bottom: 0, right: 12, minHeight: 48, justifyContent: "center", borderRadius: 24 },
  price: { fontSize: 16, fontWeight: "700", color: colors.accent, flexShrink: 1 },
  currency: { fontSize: 9, color: colors.muted, fontWeight: "500" },
  photoCount: {
    position: "absolute", left: 8, bottom: 8, paddingHorizontal: 6,
    paddingVertical: 3, borderRadius: 6, backgroundColor: "white",
    color: colors.ink, fontSize: 10, fontWeight: "600",
  },
  selectTarget: {
    position: "absolute",
    right: 2,
    top: 2,
    minWidth: 44,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  checkbox: {
    width: 25,
    height: 25,
    borderRadius: 8,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },

});
