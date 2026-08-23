import { Redirect, Stack } from "expo-router";

import { roleDestination } from "../../src/auth/routing";
import { useAuth } from "../../src/auth/useAuth";

export default function RequesterLayout() {
  const { state, me } = useAuth();
  if (state === "loading") return null;
  if (!me) return <Redirect href="/(auth)/login" />;
  if (me.user.role !== "REQUESTER") {
    return <Redirect href={roleDestination(me.user.role)} />;
  }
  return <Stack screenOptions={{ headerShown: false }} />;
}
