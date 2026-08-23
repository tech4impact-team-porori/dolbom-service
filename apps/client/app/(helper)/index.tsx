import { Pressable, SafeAreaView, StyleSheet, Text, View } from "react-native";

import { useAuth } from "../../src/auth/useAuth";

export default function HelperHome() {
  const { me, logout } = useAuth();
  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.card}>
        <Text style={styles.brand}>다로리</Text>
        <Text style={styles.greeting}>안녕하세요, {me?.user.name} 매니저님</Text>
        <Text>Role: HELPER</Text>
        <Text>Status: {me?.helper?.status ?? "확인 필요"}</Text>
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
  greeting: { color: "#1E2E27", fontSize: 22, fontWeight: "700" },
  button: { marginTop: 12, backgroundColor: "#296B55", padding: 14, borderRadius: 12 },
  buttonText: { color: "#FFFFFF", textAlign: "center", fontWeight: "700" },
});
