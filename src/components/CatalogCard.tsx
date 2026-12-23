import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { Product } from "../domain/types";
import { missingFields } from "../domain/catalog";
import { photoUri } from "../services/files";
import { useMemo } from "react";
import type { PaletteColors } from "./Theme";
import { useUi } from "./ui";

export function CatalogCard({
  product,
  selected,
  width,
  onOpen,
  onSelect,
  onShare,
}: {
  product: Product;
  selected: boolean;
  width: number;
  onOpen: () => void;
  onSelect: () => void;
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
    <View
      style={[
        card.container,
        {
          width,
          borderColor: selected ? colors.accent : colors.border,
          borderWidth: selected ? 2 : 1,
        },
      ]}
    >
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Ver ficha ${product.brand ?? ""} ${product.code}`}
        style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
      >
        <View style={card.photo}>
          {product.photoPath ? (
            <Image
              source={{
                uri: photoUri(product.thumbnailPath ?? product.photoPath)!,
              }}
              resizeMode="contain"
              style={card.image}
              accessibilityLabel={`Foto del modelo ${product.code}`}
            />
          ) : (
            <Text style={card.placeholder}>Foto pendiente</Text>
          )}
          {!!product.extraPhotoPaths?.length && (
            <Text style={card.photoCount}>+{product.extraPhotoPaths.length} fotos</Text>
          )}
        </View>
        <View style={card.body}>
          <Text style={card.brand} numberOfLines={1}>
            {product.brand ?? "Marca pendiente"}
          </Text>
          <View style={card.detailRow}>
            <Text style={card.code} numberOfLines={1}>{product.code}</Text>
            <Text style={card.status} numberOfLines={1}>
              <Text style={{ color: statusColor }}>{status}</Text>
            </Text>
          </View>
          <Text style={card.sizes} numberOfLines={1}>
            {!product.availabilityKnown
              ? "Tallas por confirmar"
              : product.availableSizes.length
                ? `Tallas ${product.availableSizes.join(" · ")}`
                : "Sin tallas disponibles"}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={`Seleccionar modelo ${product.code}`}
        accessibilityState={{ checked: selected }}
        onPress={onSelect}
        style={card.selectTarget}
      >
        <View
          style={[
            card.checkbox,
            {
              backgroundColor: selected ? colors.accent : "white",
              borderColor: selected ? colors.accent : "#6B8879",
            },
          ]}
        >
          <Text style={{ color: "white", fontWeight: "700", fontSize: 14 }}>
            {selected ? "✓" : ""}
          </Text>
        </View>
      </Pressable>
      <View style={card.footer}>
        <Text style={card.price} numberOfLines={1}>
          {product.priceCents === null ? "Sin precio" : `$${(product.priceCents / 100).toFixed(2)}`}
          {product.priceCents !== null && <Text style={card.currency}> USD</Text>}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Compartir modelo ${product.code}`}
          onPress={onShare}
          style={({ pressed }) => [card.share, pressed && { opacity: 0.6 }]}
        >
          <Text style={card.shareText}>Compartir</Text>
        </Pressable>
      </View>
    </View>
  );
}

const makeCard = (colors: PaletteColors) => StyleSheet.create({
  container: { backgroundColor: "white", borderRadius: 18, overflow: "hidden" },
  photo: {
    aspectRatio: 1,
    backgroundColor: colors.tint,
    justifyContent: "center",
    alignItems: "center",
  },
  image: { width: "100%", height: "100%" },
  placeholder: { color: colors.muted, fontSize: 12 },
  body: { paddingHorizontal: 10, paddingTop: 9, gap: 3 },
  brand: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  detailRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 4 },
  code: { fontSize: 12, color: colors.muted, fontWeight: "600", flexShrink: 1 },
  status: { fontSize: 10, fontWeight: "600", flexShrink: 1 },
  sizes: { color: colors.muted, fontSize: 11, lineHeight: 16 },
  price: { fontSize: 16, fontWeight: "700", color: colors.accent, flexShrink: 1 },
  currency: { fontSize: 9, color: colors.muted, fontWeight: "500" },
  photoCount: {
    position: "absolute", left: 8, bottom: 8, paddingHorizontal: 6,
    paddingVertical: 3, borderRadius: 6, backgroundColor: "white",
    color: colors.ink, fontSize: 10, fontWeight: "600",
  },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    paddingHorizontal: 10, gap: 2 },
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
  share: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 4,
  },
  shareText: { color: colors.accent, fontSize: 12, fontWeight: "600" },
});
