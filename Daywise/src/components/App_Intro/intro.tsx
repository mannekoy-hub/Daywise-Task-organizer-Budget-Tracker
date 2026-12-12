import { useEffect, useState } from "react";
import { Animated, Image, StyleSheet } from "react-native";

type Props = { onFinish: () => void };

export default function Intro({ onFinish }: Props) {
  const [logo] = useState(() => new Animated.Value(0));
  const [text] = useState(() => new Animated.Value(0));
  const [screen] = useState(() => new Animated.Value(1));

  useEffect(() => {
    Animated.sequence([
      Animated.timing(logo, { toValue: 1, duration: 600, useNativeDriver: true }),
      Animated.timing(text, { toValue: 1, duration: 500, useNativeDriver: true }),
      Animated.delay(700),
      Animated.timing(screen, { toValue: 0, duration: 400, useNativeDriver: true }),
    ]).start(({ finished }) => {
      if (finished) onFinish();
    });
  }, [logo, text, screen, onFinish]);

  return (
    <Animated.View style={[styles.container, { opacity: screen }]}>
      <Animated.View style={{ opacity: logo, transform: [{ scale: logo.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }] }}>
        <Image
          source={require("../../../assets/images/icon.png")}
          style={styles.logo}
          resizeMode="contain"
        />
      </Animated.View>
      <Animated.Text style={[styles.title, { opacity: text }]}>Centric</Animated.Text>
      <Animated.Text style={[styles.tagline, { opacity: text }]}>Tasks & Budget</Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "#0B1220",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 100,
  },
  logo: { width: 150, height: 150 },
  title: { color: "#FFFFFF", fontSize: 34, fontWeight: "700", letterSpacing: 2, marginTop: 16 },
  tagline: { color: "#7D96F8", fontSize: 14, marginTop: 6, letterSpacing: 1 },
});