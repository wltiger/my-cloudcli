import { useTranslation } from 'react-i18next';

type DefaultEffortFieldProps = {
  /** The levels ticked for the model, weakest first. */
  levels: string[];
  /** The chosen level; empty leaves the choice to the server and the provider's CLI. */
  value: string;
  onChange: (level: string) => void;
};

/** Which level "Default" stands for on a custom model. Rendered by ModelLibraryPanel once a level is ticked. */
export default function DefaultEffortField({ levels, value, onChange }: DefaultEffortFieldProps) {
  const { t } = useTranslation('chat');

  return (
    <div className="mt-3">
      <label className="block text-xs font-semibold text-foreground" htmlFor="custom-model-default-effort">
        {t('modelLibrary.defaultEffort')}
      </label>
      <select
        id="custom-model-default-effort"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1.5 h-9 w-full rounded-xl border border-input bg-background px-3 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <option value="">{t('modelLibrary.defaultEffortAuto')}</option>
        {levels.map((level) => <option key={level} value={level}>{level}</option>)}
      </select>
      <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
        {t('modelLibrary.defaultEffortHint')}
      </p>
    </div>
  );
}
