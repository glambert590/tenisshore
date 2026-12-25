import { Image, Text, View } from "react-native";
import { useTheme } from "./Theme";

export function BrandMark() {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center gap-2">
      <Image source={require("../../assets/sneaker-mark.png")} resizeMode="contain"
        style={{ width: 34, height: 24, tintColor: colors.accent }} accessible={false} />
      <Text accessibilityRole="header" className="text-[19px] font-extrabold tracking-tight"
        style={{ color: colors.ink }}>Tenisshore</Text>
    </View>
  );
}
