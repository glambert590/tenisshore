import { Image, Text, View } from "react-native";
import { useTheme } from "./Theme";

export function BrandMark() {
  const { colors } = useTheme();
  return (
    <View className="flex-row items-center gap-1.5">
      <Image source={require("../../assets/sneaker-mark.png")} resizeMode="contain"
        style={{ width: 29, height: 20, tintColor: colors.accent }} accessible={false} />
      <Text accessibilityRole="header" className="text-[18px] font-extrabold tracking-tight"
        style={{ color: colors.ink }}>Tenisshore</Text>
    </View>
  );
}
