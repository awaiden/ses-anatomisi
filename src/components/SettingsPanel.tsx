import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";
import { useDictionary } from "dialexjs/react";
import type studioDict from "../studio.content";
import {
  THEME_PRESETS,
  type RenderOptions,
  type ThemeConfig,
} from "../types/studio";

export interface SettingsPanelProps {
  renderOptions: RenderOptions;
  theme?: ThemeConfig;
  onOptionsChange: (
    nextOptions: RenderOptions,
    nextTheme: ThemeConfig,
  ) => void;
}

const THEME_ITEMS = Object.keys(THEME_PRESETS).map((name) => ({
  value: name,
  label: name,
}));

const ADVANCED_LAYERS: ReadonlyArray<{
  key: keyof Pick<
    RenderOptions,
    | "show_sps_graph"
    | "show_airflow_particles"
    | "show_ipa_badge"
    | "show_formant_chart"
    | "show_waveform_bar"
  >;
  label: string;
  tooltip?: string;
}> = [
  {
    key: "show_sps_graph",
    label: "Canlı Hece/Saniye Hız Göstergesi (Speedometer) & Peak",
  },
  {
    key: "show_airflow_particles",
    label: "Hava Akımı Parçacıkları (Akciğer → Ağız/Burun)",
    tooltip:
      "Patlamalı ve genizsil seslerde hava akımını parçacıklarla gösterir.",
  },
  {
    key: "show_ipa_badge",
    label: "Canlı IPA & Artikülasyon Yeri/Biçimi Rozeti",
    tooltip:
      "O an okunan fonemin IPA sembolünü ve Türkçe fonetik sınıfını gösterir.",
  },
  {
    key: "show_formant_chart",
    label: "F1 / F2 Ünlü Üçgeni (Canlı Formant Takibi)",
    tooltip:
      "Ünlülerin ağızdaki dil konumunu gerçek zamanlı F1/F2 grafiğinde gösterir.",
  },
  {
    key: "show_waveform_bar",
    label: "Sahne İçi Kompakt Dalga Formu Çubuğu",
  },
];

function SettingsSelect({
  label,
  value,
  items,
  onValueChange,
}: {
  label: string;
  value: string;
  items: Array<{ value: string; label: string }>;
  onValueChange: (value: string) => void;
}) {
  return (
    <Field className="grid grid-cols-[140px_1fr] items-center gap-2">
      <FieldLabel className="text-xs font-medium text-muted-foreground">
        {label}
      </FieldLabel>
      <Select
        items={items}
        value={value}
        onValueChange={(next) => {
          if (next) onValueChange(next);
        }}
      >
        <SelectTrigger className="flex w-full items-center justify-between gap-2 rounded-[5px] border border-input bg-card px-2.5 py-1.5 text-xs text-foreground cursor-pointer">
          <SelectValue />
          <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" className="text-muted-foreground shrink-0" />
        </SelectTrigger>
        <SelectContent className="z-50 rounded-[5px] border border-border bg-popover p-1 text-popover-foreground shadow-lg">
          {items.map((item) => (
            <SelectItem
              key={item.value}
              value={item.value}
              className="flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-xs text-foreground data-[highlighted]:bg-accent data-[selected]:font-semibold"
            >
              <span>{item.label}</span>
              <SelectItemIndicator aria-hidden="true">
                <Check size={12} strokeWidth={2.2} />
              </SelectItemIndicator>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function SettingsCheckbox({
  label,
  checked,
  tooltip,
  onCheckedChange,
  indented = false,
}: {
  label: string;
  checked: boolean;
  tooltip?: string;
  onCheckedChange: (checked: boolean) => void;
  indented?: boolean;
}) {
  return (
    <Field
      className={
        indented
          ? "!flex !flex-row items-center justify-start gap-2.5 pl-[148px]"
          : "!flex !flex-row items-center justify-start gap-2.5"
      }
    >
      <Checkbox
        checked={checked}
        onCheckedChange={(next) => onCheckedChange(next === true)}
        className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded border border-input bg-card text-primary-foreground data-[checked]:border-primary data-[checked]:bg-primary disabled:cursor-not-allowed"
      >
        <CheckboxIndicator aria-hidden="true">
          <Check size={11} strokeWidth={2.5} />
        </CheckboxIndicator>
      </Checkbox>
      <FieldLabel
        title={tooltip}
        className="cursor-pointer text-xs text-foreground"
      >
        {label}
      </FieldLabel>
    </Field>
  );
}

export function SettingsPanel({
  renderOptions,
  theme,
  onOptionsChange,
}: SettingsPanelProps) {
  const dict = useDictionary<"studio", (typeof studioDict)["dictionary"]["tr"]>("studio");

  const aspectItems = [
    { value: "9:16", label: dict.settings.ratio916 },
    { value: "4:5", label: dict.settings.ratio45 },
    { value: "16:9", label: dict.settings.ratio169 },
    { value: "1:1", label: dict.settings.ratio11 },
  ];
  const fpsItems = [
    { value: "30", label: dict.settings.fps30 },
    { value: "60", label: dict.settings.fps60 },
  ];
  const layerLabels: Record<string, string> = {
    show_sps_graph: dict.settings.spsGauge,
    show_airflow_particles: dict.settings.airflow,
    show_ipa_badge: dict.settings.ipaBadge,
    show_formant_chart: dict.settings.formantChart,
    show_waveform_bar: dict.settings.waveformBar,
  };
  const layerTooltips: Record<string, string | undefined> = {
    show_airflow_particles: dict.settings.airflowTip,
    show_ipa_badge: dict.settings.ipaBadgeTip,
    show_formant_chart: dict.settings.formantChartTip,
  };

  const emitChange = (patch: Partial<RenderOptions>) => {
    const nextOptions: RenderOptions = {
      ...renderOptions,
      ...patch,
    };
    const preset = THEME_PRESETS[nextOptions.theme_name];
    const baseTheme =
      preset ?? theme ?? THEME_PRESETS["Ses Anatomisi Classic"];
    const nextTheme: ThemeConfig = {
      ...baseTheme,
      speaker_palette: [...baseTheme.speaker_palette],
    };
    onOptionsChange(nextOptions, nextTheme);
  };

  return (
    <div className="sa-settings-panel flex h-full flex-col gap-3 p-1 text-xs text-foreground">
      <FieldSet className="m-0 flex flex-col gap-2.5 rounded-md border border-border bg-card p-3.5">
        <FieldLegend className="px-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
          {dict.settings.videoSection}
        </FieldLegend>
        <FieldGroup className="flex flex-col gap-2.5">
          <SettingsSelect
            label={dict.settings.themePreset}
            value={renderOptions.theme_name}
            items={THEME_ITEMS}
            onValueChange={(theme_name) => emitChange({ theme_name })}
          />

          <SettingsSelect
            label={dict.settings.aspectRatio}
            value={renderOptions.aspect_ratio}
            items={aspectItems}
            onValueChange={(aspect_ratio) => emitChange({ aspect_ratio })}
          />

          <SettingsSelect
            label={dict.settings.fps}
            value={String(renderOptions.fps)}
            items={fpsItems}
            onValueChange={(fpsStr) => emitChange({ fps: Number(fpsStr) || 30 })}
          />

          <Field className="grid grid-cols-[140px_1fr] items-center gap-2">
            <FieldLabel className="text-xs font-medium text-muted-foreground">
              {dict.settings.watermark}
            </FieldLabel>
            <Input
              value={renderOptions.watermark}
              onValueChange={(watermark) => emitChange({ watermark })}
              className="min-w-0 rounded-[5px] border border-input bg-background px-2.5 py-1.5 text-xs text-foreground outline-none"
            />
          </Field>

          <SettingsCheckbox
            label={dict.settings.showWatermark}
            checked={renderOptions.show_watermark}
            onCheckedChange={(show_watermark) => emitChange({ show_watermark })}
            indented
          />

          <SettingsCheckbox
            label={dict.settings.showInstagram}
            checked={renderOptions.show_instagram_icon}
            onCheckedChange={(show_instagram_icon) =>
              emitChange({ show_instagram_icon })
            }
            indented
          />
        </FieldGroup>
      </FieldSet>

      <FieldSet className="m-0 flex flex-col gap-2.5 rounded-md border border-border bg-card p-3.5">
        <FieldLegend className="px-1.5 text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
          {dict.settings.layersSection}
        </FieldLegend>
        <FieldGroup className="flex flex-col gap-2.5">
          {ADVANCED_LAYERS.map((layer) => (
            <SettingsCheckbox
              key={layer.key}
              label={layerLabels[layer.key] ?? layer.label}
              checked={renderOptions[layer.key]}
              tooltip={layerTooltips[layer.key] ?? layer.tooltip}
              onCheckedChange={(val) => emitChange({ [layer.key]: val })}
            />
          ))}

          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {dict.settings.classicTip}
          </p>
        </FieldGroup>
      </FieldSet>
    </div>
  );
}
