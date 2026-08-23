import { Redirect } from "expo-router";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { roleDestination } from "../src/auth/routing";
import { useAuth } from "../src/auth/useAuth";

export default function IndexScreen() {
  const { state, me } = useAuth();
  if (state === "loading") {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#296B55" />
      </View>
    );
  }
  if (!me) return <Redirect href="/(auth)/login" />;
  return <Redirect href={roleDestination(me.user.role)} />;
}

const styles = StyleSheet.create({
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },
});
