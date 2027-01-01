import { SettingsProvider } from "@/shell/SettingsContext";
import { ShellLayout } from "@/shell/ShellLayout";

export default function App() {
  return (
    <SettingsProvider>
      <ShellLayout />
    </SettingsProvider>
  );
}
