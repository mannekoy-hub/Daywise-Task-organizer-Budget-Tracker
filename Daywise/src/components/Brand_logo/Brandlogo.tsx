import { Image } from "react-native";
import { useTheme } from "@/theme/themeProvider";

// Transparent images, so the app's own background shows through
const LOGO_DARK = require("../../../assets/images/header-logo-dark.png"); // light text
const LOGO_LIGHT = require("../../../assets/images/header-logo-light.png"); // dark text

export default function BrandLogo() {
  const { mode } = useTheme();
  return (
    <Image
      source={mode === "dark" ? LOGO_DARK : LOGO_LIGHT}
      style={{ width: 184, height: 52, alignSelf: "flex-start" }}
      resizeMode="contain"
      accessibilityLabel="Centric: Tasks and Budget"
    />
  );
}