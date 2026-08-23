import { router } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { ApiClientError } from "../../src/api/client";
import { loginErrorMessage } from "../../src/api/errors";
import { roleDestination } from "../../src/auth/routing";
import { useAuth } from "../../src/auth/useAuth";

export default function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const current = await login(email, password);
      router.replace(roleDestination(current.user.role));
    } catch (caught) {
      setError(
        loginErrorMessage(
          caught instanceof ApiClientError ? caught.responseBody : caught,
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.card}>
        <Text style={styles.brand}>다로리</Text>
        <Text style={styles.title}>로그인</Text>
        <TextInput
          accessibilityLabel="이메일"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          onChangeText={setEmail}
          placeholder="이메일"
          style={styles.input}
          value={email}
        />
        <TextInput
          accessibilityLabel="비밀번호"
          autoComplete="current-password"
          onChangeText={setPassword}
          onSubmitEditing={() => void submit()}
          placeholder="비밀번호"
          secureTextEntry
          style={styles.input}
          value={password}
        />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable
          accessibilityRole="button"
          disabled={submitting}
          onPress={() => void submit()}
          style={({ pressed }) => [
            styles.button,
            (pressed || submitting) && styles.buttonMuted,
          ]}
        >
          {submitting ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.buttonText}>로그인</Text>
          )}
        </Pressable>
        <Text accessibilityRole="text" style={styles.todoLink}>
          돌봄매니저 지원하기 · 준비 중
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#F4F7F3",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: { width: "100%", maxWidth: 420, gap: 14 },
  brand: { color: "#296B55", fontSize: 32, fontWeight: "800" },
  title: { color: "#1E2E27", fontSize: 22, fontWeight: "700", marginBottom: 8 },
  input: {
    backgroundColor: "#FFFFFF",
    borderColor: "#CCD7D0",
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  error: { color: "#B42318", fontSize: 14 },
  button: {
    alignItems: "center",
    backgroundColor: "#296B55",
    borderRadius: 12,
    minHeight: 50,
    justifyContent: "center",
  },
  buttonMuted: { opacity: 0.65 },
  buttonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  todoLink: { color: "#64736B", textAlign: "center", marginTop: 8 },
});
