import { useCallback, useState } from "react";
import { View } from "react-native";
import { Stack } from "expo-router";
import { ThemeProvider, useTheme } from "@/theme/themeProvider";
import { WorkspaceProvider } from "@/context/WorkspaceContext";
import { useTaskNotifications } from "@/notifications/notifications";
import Intro from "@/components/App_Intro/intro";

function RootStack() {
  const { colors } = useTheme();
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}
    />
  );
}

export default function RootLayout() {
  useTaskNotifications();
  const [showIntro, setShowIntro] = useState(true);
  const handleFinish = useCallback(() => setShowIntro(false), []);

  return (
    <ThemeProvider>
      <View style={{ flex: 1 }}>
        <WorkspaceProvider>
          <RootStack />
        </WorkspaceProvider>
        {showIntro && <Intro onFinish={handleFinish} />}
      </View>
    </ThemeProvider>
  );
}