import { Toolbar, ToolbarButton, ToolbarSeparator } from "@ui-sdk/react/toolbar";
import {
  FilePlus2,
  Folder,
  FolderOpen,
  Languages,
  Moon,
  Music2,
  Save,
  SlidersHorizontal,
  Sun,
} from "lucide-react";
import { useDialex, useDictionary } from "dialexjs/react";
import { useTheme } from "next-themes";
import type studioDict from "../studio.content";

export interface StudioToolbarProps {
  liveMicActive: boolean;
  onNewProject: () => void;
  onLoadDemo: () => void;
  onOpenProject: () => void;
  onSaveProject: () => void;
  onOpenAudio: () => void;
  onOpenOutputFolder: () => void;
  outputDir?: string;
  className?: string;
}

export function StudioToolbar({
  liveMicActive,
  onNewProject,
  onLoadDemo,
  onOpenProject,
  onSaveProject,
  onOpenAudio,
  onOpenOutputFolder,
  outputDir,
  className,
}: StudioToolbarProps) {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const { locale, setLocale } = useDialex();
  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");

  return (
    <Toolbar
      aria-label={dict.toolbar.ariaToolbar}
      className={className ? `studio-toolbar ${className}` : "studio-toolbar"}
    >
      <span className="font-mono text-[11px] font-bold tracking-[0.12em] text-foreground select-none px-1">
        SES ANATOMİSİ
      </span>
      <ToolbarSeparator />
      <ToolbarButton onClick={onNewProject}>
        <FilePlus2 size={14} strokeWidth={1.75} aria-hidden="true" />
        {dict.toolbar.newProject}
      </ToolbarButton>
      <ToolbarButton onClick={onLoadDemo}>
        <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
        {dict.toolbar.loadDemo}
      </ToolbarButton>
      <ToolbarButton onClick={onOpenProject}>
        <FolderOpen size={14} strokeWidth={1.75} aria-hidden="true" />
        {dict.toolbar.openProject}
      </ToolbarButton>
      <ToolbarButton onClick={onSaveProject}>
        <Save size={14} strokeWidth={1.75} aria-hidden="true" />
        {dict.toolbar.saveProject}
      </ToolbarButton>
      <ToolbarSeparator />
      <ToolbarButton onClick={onOpenAudio}>
        <Music2 size={14} strokeWidth={1.75} aria-hidden="true" />
        {dict.toolbar.openAudio}
      </ToolbarButton>
      <ToolbarButton
        onClick={onOpenOutputFolder}
        title={outputDir ? `${dict.toolbar.openOutputFolder}: ${outputDir}` : undefined}
      >
        <Folder size={14} strokeWidth={1.75} aria-hidden="true" />
        {dict.toolbar.openOutputFolder}
      </ToolbarButton>
      <div className="studio-toolbar-spacer" aria-hidden="true" />
      <ToolbarButton
        aria-label={dict.toolbar.switchLocale}
        title={dict.toolbar.switchLocale}
        onClick={() => setLocale(locale === "tr" ? "en" : "tr")}
      >
        <Languages size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="font-mono text-[11px]">{locale.toUpperCase()}</span>
      </ToolbarButton>
      <ToolbarButton
        aria-label="Tema değiştir"
        title={isDark ? dict.toolbar.toggleThemeLight : dict.toolbar.toggleThemeDark}
        onClick={() => setTheme(isDark ? "light" : "dark")}
      >
        {isDark ? (
          <Sun size={14} strokeWidth={1.75} aria-hidden="true" />
        ) : (
          <Moon size={14} strokeWidth={1.75} aria-hidden="true" />
        )}
      </ToolbarButton>
      <span
        className="studio-mode-badge"
        data-slot="mode-badge"
        data-mode={liveMicActive ? "mic" : "studio"}
        role="status"
        aria-live="polite"
      >
        {liveMicActive ? dict.toolbar.modeMic : dict.toolbar.modeStudio}
      </span>
    </Toolbar>
  );
}
