import { Redirect } from "expo-router";
import { Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";

import { roleDestination } from "../src/auth/routing";
import { useAuth } from "../src/auth/useAuth";

export default function AdminNotSupported() {
  const { state, me, logout } = useAuth();
  if (state === "loading") return null;
  if (!me) return <Redirect href="/(auth)/login" />;
  if (me.user.role !== "ADMIN") {
    return <Redirect href={roleDestination(me.user.role)} />;
  }
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.card}>
        <Text style={styles.brand}>다로리</Text>
        <Text style={styles.title}>관리자 대시보드는 별도 서비스입니다.</Text>
        <Text style={styles.body}>이 앱에서는 돌봄매니저와 요청자 화면만 제공합니다.</Text>
        <Pressable onPress={() => void logout()} style={styles.button}>
          <Text style={styles.buttonText}>로그아웃</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: "#F4F7F3", justifyContent: "center", padding: 24 },
  card: { alignSelf: "center", width: "100%", maxWidth: 480, gap: 12 },
  brand: { color: "#296B55", fontSize: 32, fontWeight: "800" },
  title: { color: "#1E2E27", fontSize: 22, fontWeight: "700" },
  body: { color: "#64736B", fontSize: 16 },
  button: { marginTop: 12, backgroundColor: "#296B55", padding: 14, borderRadius: 12 },
  buttonText: { color: "#FFFFFF", textAlign: "center", fontWeight: "700" },
});
