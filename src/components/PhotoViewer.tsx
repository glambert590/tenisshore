import { useRef, useState } from "react";
import { FlatList, Image, Modal, Pressable, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export function PhotoViewer({ uris, initialIndex, onClose }: {
  uris: string[];
  initialIndex: number;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(initialIndex);
  const list = useRef<FlatList<string>>(null);
  function show(next: number) {
    if (next < 0 || next >= uris.length) return;
    list.current?.scrollToIndex({ index: next, animated: true });
    setIndex(next);
  }
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <SafeAreaView className="flex-1 bg-neutral-950" accessibilityViewIsModal>
        <View className="flex-row items-center justify-between px-4 py-2">
          <Text className="font-bold text-white" accessibilityLiveRegion="polite">{index + 1} de {uris.length}</Text>
          <Pressable accessibilityRole="button" onPress={onClose} className="min-h-12 justify-center px-3">
            <Text className="font-bold text-white">Cerrar galería</Text>
          </Pressable>
        </View>
        <FlatList
          ref={list}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          data={uris}
          keyExtractor={(uri, position) => `${uri}-${position}`}
          initialScrollIndex={initialIndex}
          getItemLayout={(_, position) => ({ index: position, length: width, offset: position * width })}
          onMomentumScrollEnd={({ nativeEvent }) => {
            setIndex(Math.max(0, Math.min(uris.length - 1, Math.round(nativeEvent.contentOffset.x / width))));
          }}
          renderItem={({ item, index: position }) => (
            <View style={{ width }}>
              <Image source={{ uri: item }} className="flex-1 w-full" resizeMode="contain"
                accessibilityLabel={`Foto ${position + 1} de ${uris.length}`} />
            </View>
          )}
        />
        {uris.length > 1 && (
          <View className="flex-row justify-between px-4 py-2">
            <Pressable accessibilityRole="button" disabled={index === 0} onPress={() => show(index - 1)} className="min-h-12 justify-center px-3">
              <Text className={index === 0 ? "text-neutral-400" : "text-white"}>Anterior</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={index === uris.length - 1} onPress={() => show(index + 1)} className="min-h-12 justify-center px-3">
              <Text className={index === uris.length - 1 ? "text-neutral-400" : "text-white"}>Siguiente</Text>
            </Pressable>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}
