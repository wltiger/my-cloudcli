import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Check,
  Copy,
  EyeOff,
  Loader2,
  LockKeyhole,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';

import { Badge, Button, Input, LLMProviderLogo } from '@/shared/ui';
import type {
  CustomProviderModelInput,
  LLMProvider,
  ProviderModelActions,
  ProviderModelOption,
  ProviderModelsDefinition,
} from '@/shared/types';
import ClaudeCustomEndpointFields, {
  buildClaudeCustomEndpointPayload,
  EMPTY_CUSTOM_ENDPOINT,
  readClaudeCustomEndpointFromOption,
  type ClaudeCustomEndpointValue,
} from '@/modules/chat/modals/ClaudeCustomEndpointFields';
import ClaudeSystemPromptFields, {
  buildClaudeSystemPromptPayload,
  EMPTY_SYSTEM_PROMPT,
  readClaudeSystemPromptFromOption,
  type ClaudeSystemPromptValue,
} from '@/modules/chat/modals/ClaudeSystemPromptFields';
import CustomModelArrangeControls from '@/modules/chat/modals/CustomModelArrangeControls';
import DefaultEffortField from '@/modules/chat/modals/DefaultEffortField';
import { useCustomModelArrangement } from '@/modules/chat/hooks/useCustomModelArrangement';
import { nextModelVariantId, sentModelId } from '@/modules/chat/utils/modelVariants';

const PROVIDERS: Array<{ id: LLMProvider; label: string }> = [
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'opencode', label: 'OpenCode' },
  { id: 'antigravity', label: 'Antigravity' },
];

type ModelLibraryPanelProps = {
  initialProvider: LLMProvider;
  providerModelCatalog: Partial<Record<LLMProvider, ProviderModelsDefinition>>;
  actions: ProviderModelActions;
  onDone?: () => void;
};

/**
 * Rendered by chat's ProviderSelectionEmptyState and CommandResultModal so the
 * user can browse each provider's model catalog and add or remove custom models.
 *
 * It is dialog body rather than a dialog — it opens no overlay of its own, and
 * each consumer supplies the Dialog around it. That is why it sits in modals/
 * with no Dialog in the file.
 */
export default function ModelLibraryPanel({
  initialProvider,
  providerModelCatalog,
  actions,
  onDone,
}: ModelLibraryPanelProps) {
  const { t } = useTranslation();
  const [selectedProvider, setSelectedProvider] = useState(initialProvider);
  const [editing, setEditing] = useState<ProviderModelOption | null>(null);
  const [model, setModel] = useState('');
  const [modelId, setModelId] = useState('');
  const [customEndpoint, setCustomEndpoint] = useState<ClaudeCustomEndpointValue>(EMPTY_CUSTOM_ENDPOINT);
  // The Claude form's system prompt choice (default, agent or custom text).
  // The panel owns it so it resets and loads per model like the other form
  // fields, and turns it into the create/update payload on save.
  const [systemPrompt, setSystemPrompt] = useState<ClaudeSystemPromptValue>(EMPTY_SYSTEM_PROMPT);
  // Effort levels ticked in the form; they become the custom model's declared
  // levels, which is what makes the composer offer Reasoning for it.
  const [effortLevels, setEffortLevels] = useState<string[]>([]);
  // The level "Default" should stand for; empty, or no longer ticked, means automatic.
  const [defaultEffort, setDefaultEffort] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const [saving, setSaving] = useState(false);
  const [deletingRecordId, setDeletingRecordId] = useState<number | null>(null);
  const [confirmDeleteRecordId, setConfirmDeleteRecordId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Providers whose "use only my models" change is still saving. Their
  // checkbox cannot fire a second request before the server's catalog comes
  // back. Kept per provider: the user can switch tabs mid-request, and the
  // other tabs' checkboxes must stay usable.
  const [customModelsOnlySavingProviders, setCustomModelsOnlySavingProviders] = useState<LLMProvider[]>([]);
  // The last failed change per provider, shown next to that provider's
  // checkbox rather than in the add/edit form, whose own error belongs to the
  // model being edited. A failure that lands after a tab switch waits on the
  // tab that issued it.
  const [customModelsOnlyErrors, setCustomModelsOnlyErrors] = useState<Partial<Record<LLMProvider, string>>>({});
  // Bedrock refreshes under way and their last failures, per provider, as for
  // "use only my models": a refresh that settles after a tab switch belongs to
  // the tab that issued it.
  const [bedrockRefreshingProviders, setBedrockRefreshingProviders] = useState<LLMProvider[]>([]);
  const [bedrockRefreshErrors, setBedrockRefreshErrors] = useState<Partial<Record<LLMProvider, string>>>({});

  useEffect(() => {
    setSelectedProvider(initialProvider);
  }, [initialProvider]);

  const options = useMemo(
    () => providerModelCatalog[selectedProvider]?.OPTIONS ?? [],
    [providerModelCatalog, selectedProvider],
  );
  const customModels = useMemo(
    () => options.filter((option) => option.isCustom),
    [options],
  );
  const predefinedModels = useMemo(
    () => options.filter((option) => !option.isCustom),
    [options],
  );
  // Levels a custom model of this provider may declare, weakest first, exactly
  // as the server validates them. They come with the catalog rather than from
  // its built-in models, whose effort metadata depends on which upstream
  // providers this machine has connected (OpenCode). Empty for providers
  // without effort support, which hides the section entirely.
  const providerEffortLevels = providerModelCatalog[selectedProvider]?.EFFORT_LEVELS ?? [];
  const selectedEffortLevels = providerEffortLevels.filter((level) => effortLevels.includes(level));
  const selectedProviderLabel = PROVIDERS.find((entry) => entry.id === selectedProvider)?.label;
  const customModelsOnly = providerModelCatalog[selectedProvider]?.CUSTOM_MODELS_ONLY === true;
  // The server only hides the built-ins while a custom model that is on exists.
  const builtInModelsHidden = customModelsOnly && customModels.some((option) => !option.isDisabled);
  const { arranging, arrangeError, move, setDisabled } = useCustomModelArrangement(
    selectedProvider,
    customModels,
    actions.applyCatalog,
  );
  const savingCustomModelsOnly = customModelsOnlySavingProviders.includes(selectedProvider);
  const customModelsOnlyError = customModelsOnlyErrors[selectedProvider];
  // Present while the provider's CLI runs on Amazon Bedrock: the rows below
  // that are not custom are then Bedrock's own models.
  const bedrockSource = providerModelCatalog[selectedProvider]?.BEDROCK;
  const refreshingBedrock = bedrockRefreshingProviders.includes(selectedProvider);
  const bedrockRefreshError = bedrockRefreshErrors[selectedProvider];

  const resetForm = () => {
    setEditing(null);
    setModel('');
    setModelId('');
    setCustomEndpoint(EMPTY_CUSTOM_ENDPOINT);
    setSystemPrompt(EMPTY_SYSTEM_PROMPT);
    setEffortLevels([]);
    setDefaultEffort('');
    setError(null);
  };

  const selectProvider = (provider: LLMProvider) => {
    setSelectedProvider(provider);
    setConfirmDeleteRecordId(null);
    setNotice(null);
    resetForm();
  };

  /** Refreshes the provider whose tab issued it, and keeps the outcome with that provider. */
  const handleBedrockRefresh = async (provider: LLMProvider) => {
    setBedrockRefreshingProviders((current) => [...current, provider]);
    setBedrockRefreshErrors((current) => ({ ...current, [provider]: undefined }));
    try {
      await actions.refresh(provider);
    } catch (refreshError) {
      setBedrockRefreshErrors((current) => ({
        ...current,
        [provider]: refreshError instanceof Error ? refreshError.message : t('chat:modelLibrary.bedrockRefreshFailed'),
      }));
    } finally {
      setBedrockRefreshingProviders((current) => current.filter((entry) => entry !== provider));
    }
  };

  /** Saves the flag for the provider whose tab issued it, even if the user has since switched tabs. */
  const handleCustomModelsOnlyChange = async (provider: LLMProvider, enabled: boolean) => {
    setCustomModelsOnlySavingProviders((current) => [...current, provider]);
    setCustomModelsOnlyErrors((current) => ({ ...current, [provider]: undefined }));
    try {
      await actions.setCustomModelsOnly(provider, enabled);
    } catch {
      setCustomModelsOnlyErrors((current) => ({
        ...current,
        [provider]: t('chat:modelLibrary.customModelsOnlyFailed'),
      }));
    } finally {
      setCustomModelsOnlySavingProviders((current) => current.filter((entry) => entry !== provider));
    }
  };

  const fillForm = (option: ProviderModelOption) => {
    setModel(option.label);
    setModelId(option.value);
    setCustomEndpoint(readClaudeCustomEndpointFromOption(selectedProvider, option));
    setSystemPrompt(readClaudeSystemPromptFromOption(selectedProvider, option));
    setEffortLevels(option.effort?.values.map((level) => level.value) ?? []);
    setDefaultEffort(option.effort?.default ?? '');
    setConfirmDeleteRecordId(null);
    setNotice(null);
    setError(null);
  };

  const startEditing = (option: ProviderModelOption) => {
    setEditing(option);
    fillForm(option);
  };

  /** Fills the add form with everything `option` has; saving creates a second model. */
  const startCopying = (option: ProviderModelOption) => {
    setEditing(null);
    fillForm(option);
    setModel(t('chat:modelLibrary.copyName', { name: option.label }).slice(0, 80));
    if (selectedProvider === 'claude') {
      setModelId(nextModelVariantId(option.value, options.map((entry) => entry.value)));
    }
    // On a phone the form is above the list, out of view.
    formRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  };

  const toggleEffortLevel = (level: string) => {
    setEffortLevels((current) => (
      current.includes(level) ? current.filter((value) => value !== level) : [...current, level]
    ));
  };

  /**
   * Effort part of the save payload. Omitted for providers without effort
   * support; otherwise the ticked levels in display order, or `null` to clear
   * them. A default counts while its level stays ticked.
   */
  const buildEffortInput = (): CustomProviderModelInput['effort'] => {
    if (providerEffortLevels.length === 0) {
      return undefined;
    }

    if (selectedEffortLevels.length === 0) {
      return null;
    }

    return selectedEffortLevels.includes(defaultEffort)
      ? { values: selectedEffortLevels, default: defaultEffort }
      : { values: selectedEffortLevels };
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedModel = model.trim();
    const normalizedId = modelId.trim();
    if (!normalizedModel || !normalizedId) {
      setError(t('chat:misc.enterModelInfo'));
      return;
    }
    // Same rule as the server: some gateways name models with spaces.
    if (/[^\S ]/.test(normalizedId)) {
      setError('Model IDs cannot contain line breaks or tabs.');
      return;
    }

    const endpointPayload = buildClaudeCustomEndpointPayload(selectedProvider, customEndpoint);
    const systemPromptPayload = buildClaudeSystemPromptPayload(selectedProvider, systemPrompt);

    const effort = buildEffortInput();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (editing) {
        await actions.update(selectedProvider, editing, {
          model: normalizedModel,
          id: normalizedId,
          ...endpointPayload,
          ...systemPromptPayload,
          ...(effort === undefined ? {} : { effort }),
        });
        setNotice(`${normalizedModel} was updated.`);
      } else {
        await actions.create(selectedProvider, {
          model: normalizedModel,
          id: normalizedId,
          ...endpointPayload,
          ...systemPromptPayload,
          ...(effort === undefined ? {} : { effort }),
        });
        setNotice(`${normalizedModel} was added.`);
      }
      resetForm();
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : t('chat:misc.modelSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (option: ProviderModelOption) => {
    if (!option.recordId) {
      return;
    }

    setDeletingRecordId(option.recordId);
    setError(null);
    setNotice(null);
    try {
      await actions.remove(selectedProvider, option);
      if (editing?.recordId === option.recordId) {
        resetForm();
      }
      setConfirmDeleteRecordId(null);
      setNotice(`${option.label} was deleted.`);
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : t('chat:misc.modelDeleteFailed'));
    } finally {
      setDeletingRecordId(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex shrink-0 flex-col gap-3 border-b border-border/70 pb-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
              <Plus className="h-4 w-4" />
            </span>
            <div>
              <p className="text-base font-semibold tracking-tight text-foreground">Model library</p>
              <p className="text-xs leading-5 text-muted-foreground">
                Add model IDs supported by your provider. Built-in models stay locked.
              </p>
            </div>
          </div>
        </div>
        {onDone && (
          <Button type="button" variant="outline" size="sm" onClick={onDone} className="shrink-0 rounded-xl">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to models
          </Button>
        )}
      </div>

      <div className="scrollbar-thin flex shrink-0 gap-1 overflow-x-auto rounded-xl border border-border/70 bg-muted/25 p-1">
        {PROVIDERS.map((provider) => {
          const selected = provider.id === selectedProvider;
          return (
            <button
              key={provider.id}
              type="button"
              onClick={() => selectProvider(provider.id)}
              aria-pressed={selected}
              className={`flex min-w-fit flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                selected
                  ? 'bg-background text-foreground shadow-sm ring-1 ring-border/70'
                  : 'text-muted-foreground hover:bg-background/60 hover:text-foreground'
              }`}
            >
              <LLMProviderLogo provider={provider.id} className="h-4 w-4" />
              {provider.label}
            </button>
          );
        })}
      </div>

      <div className="scrollbar-thin grid min-h-0 flex-1 items-start gap-4 overflow-y-auto pr-1 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(20rem,1.2fr)]">
        <form
          ref={formRef}
          onSubmit={handleSubmit}
          className="h-fit rounded-2xl border border-border/70 bg-muted/20 p-4 shadow-sm"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-foreground">
                {editing ? 'Edit custom model' : 'Add a custom model'}
              </p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                The ID is sent to {selectedProviderLabel} exactly as written.
              </p>
            </div>
            {editing && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={resetForm}
                className="h-8 w-8 rounded-lg"
                aria-label={t('chat:misc.cancelEditing')}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>

          <label className="mt-4 block text-xs font-semibold text-foreground" htmlFor="custom-model-name">
            Model name
          </label>
          <Input
            id="custom-model-name"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            maxLength={80}
            placeholder="e.g. GPT-5.5 Pro"
            autoComplete="off"
            className="mt-1.5 h-10 rounded-xl bg-background"
          />

          <label className="mt-4 block text-xs font-semibold text-foreground" htmlFor="custom-model-id">
            Model ID
          </label>
          <Input
            id="custom-model-id"
            value={modelId}
            onChange={(event) => setModelId(event.target.value)}
            maxLength={200}
            placeholder="e.g. gpt-5.5-pro"
            autoComplete="off"
            spellCheck={false}
            className="mt-1.5 h-10 rounded-xl bg-background font-mono"
          />
          <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
            Use the exact identifier accepted by the provider CLI.
          </p>
          {selectedProvider === 'claude' && modelId.includes('#') && (
            <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
              {t('chat:modelLibrary.sentAs', { id: sentModelId(modelId) })}
            </p>
          )}

          {providerEffortLevels.length > 0 && (
            <fieldset className="mt-4">
              <legend className="text-xs font-semibold text-foreground">
                {t('chat:modelLibrary.effortLevels')}
              </legend>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {providerEffortLevels.map((level) => {
                  const selected = effortLevels.includes(level);
                  return (
                    <button
                      key={level}
                      type="button"
                      onClick={() => toggleEffortLevel(level)}
                      aria-pressed={selected}
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                        selected
                          ? 'border-primary/40 bg-primary/10 text-foreground'
                          : 'border-border/70 bg-background text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {level}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                {t('chat:modelLibrary.effortLevelsHint')}
              </p>
              {selectedEffortLevels.length > 0 && (
                <DefaultEffortField
                  levels={selectedEffortLevels}
                  value={selectedEffortLevels.includes(defaultEffort) ? defaultEffort : ''}
                  onChange={setDefaultEffort}
                />
              )}
            </fieldset>
          )}

          {selectedProvider === 'claude' && (
            <ClaudeCustomEndpointFields value={customEndpoint} onChange={setCustomEndpoint} />
          )}
          {selectedProvider === 'claude' && (
            <ClaudeSystemPromptFields value={systemPrompt} onChange={setSystemPrompt} />
          )}

          {error && (
            <div role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          )}
          {notice && !error && (
            <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              <Check className="h-3.5 w-3.5" />
              {notice}
            </div>
          )}

          <Button type="submit" disabled={saving} className="mt-4 w-full rounded-xl">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
            {saving ? 'Saving…' : editing ? 'Save changes' : 'Add model'}
          </Button>
        </form>

        <div className="min-h-0 space-y-4">
          <section>
            <div className="mb-2 flex items-center justify-between gap-3 px-1">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">Your models</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">Editable and stored in auth.db</p>
              </div>
              <Badge variant="secondary" className="rounded-full text-[10px]">{customModels.length}</Badge>
            </div>

            <label className="mb-2 flex cursor-pointer items-start gap-3 rounded-2xl border border-border/70 bg-background/70 px-3 py-2.5">
              <input
                type="checkbox"
                checked={customModelsOnly}
                disabled={savingCustomModelsOnly}
                onChange={(event) => void handleCustomModelsOnlyChange(selectedProvider, event.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-border accent-primary"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-foreground">
                  {t('chat:modelLibrary.customModelsOnly')}
                </span>
                <span className="mt-0.5 block text-[11px] leading-4 text-muted-foreground">
                  {t('chat:modelLibrary.customModelsOnlyHint', { provider: selectedProviderLabel })}
                </span>
              </span>
            </label>
            {customModelsOnlyError && (
              <div role="alert" className="mb-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {customModelsOnlyError}
              </div>
            )}

            {arrangeError && (
              <div role="alert" className="mb-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {arrangeError}
              </div>
            )}

            {customModels.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border bg-background/60 px-4 py-7 text-center">
                <p className="text-sm font-medium text-foreground">No custom models yet</p>
                <p className="mt-1 text-xs text-muted-foreground">Add one with the form and it will appear in every model picker.</p>
              </div>
            ) : (
              <div className="space-y-2">
                {customModels.map((option, index) => {
                  const confirming = confirmDeleteRecordId === option.recordId;
                  const deleting = deletingRecordId === option.recordId;
                  return (
                    <div key={option.recordId ?? option.value} className="rounded-2xl border border-primary/20 bg-primary/[0.04] p-3">
                      <div className={`flex items-start gap-3 ${option.isDisabled ? 'opacity-55' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-sm font-semibold text-foreground">{option.label}</p>
                            <Badge className="rounded-full px-2 py-0 text-[9px]">Custom</Badge>
                          </div>
                          <p className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{option.value}</p>
                          {option.effort && option.effort.values.length > 0 && (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              {t('chat:modelLibrary.effortSummary', {
                                levels: option.effort.values.map((level) => level.value).join(' · '),
                              })}
                            </p>
                          )}
                        </div>
                        {!confirming && (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => startEditing(option)}
                              className="h-8 w-8 rounded-lg"
                              aria-label={`Edit ${option.label}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => startCopying(option)}
                              className="h-8 w-8 rounded-lg"
                              aria-label={t('chat:modelLibrary.copyModel', { name: option.label })}
                              title={t('chat:modelLibrary.copyModel', { name: option.label })}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() => setConfirmDeleteRecordId(option.recordId ?? null)}
                              className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={`Delete ${option.label}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </div>
                      {!confirming && (
                        <CustomModelArrangeControls
                          option={option}
                          index={index}
                          count={customModels.length}
                          busy={arranging}
                          onMove={(toIndex) => void move(index, toIndex)}
                          onSetDisabled={(disabled) => void setDisabled(option, disabled)}
                        />
                      )}
                      {confirming && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-3">
                          <p className="text-xs text-muted-foreground">Delete this model from all pickers?</p>
                          <div className="flex items-center gap-2">
                            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDeleteRecordId(null)} className="h-8 rounded-lg">
                              Cancel
                            </Button>
                            <Button type="button" variant="destructive" size="sm" disabled={deleting} onClick={() => void handleDelete(option)} className="h-8 rounded-lg">
                              {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                              Delete
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between gap-3 px-1">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">Built-in models</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {bedrockSource?.refreshedAt
                    ? t('chat:modelLibrary.bedrockModelsHint')
                    : 'Maintained by CloudCLI and read-only'}
                </p>
              </div>
              {!builtInModelsHidden && (
                <Badge variant="secondary" className="rounded-full text-[10px]">{predefinedModels.length}</Badge>
              )}
            </div>
            {bedrockSource && (
              <div className="mb-2 rounded-2xl border border-border/70 bg-background/70 px-3 py-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-foreground">
                      {t('chat:modelLibrary.bedrockSource', { region: bedrockSource.region })}
                    </p>
                    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                      {bedrockSource.refreshedAt
                        ? t('chat:modelLibrary.bedrockListedAt', {
                          time: new Date(bedrockSource.refreshedAt).toLocaleString(),
                        })
                        : t('chat:modelLibrary.bedrockNotListed')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={refreshingBedrock}
                    onClick={() => void handleBedrockRefresh(selectedProvider)}
                    className="h-8 shrink-0 rounded-lg"
                  >
                    {refreshingBedrock
                      ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
                    {t('chat:modelLibrary.bedrockRefresh')}
                  </Button>
                </div>
                {(bedrockRefreshError ?? bedrockSource.error) && (
                  <p role="alert" className="mt-2 break-words text-[11px] leading-4 text-destructive">
                    {bedrockRefreshError ?? bedrockSource.error}
                  </p>
                )}
              </div>
            )}
            {builtInModelsHidden ? (
              <div className="flex items-center gap-2 rounded-2xl border border-dashed border-border bg-background/60 px-4 py-3 text-xs text-muted-foreground">
                <EyeOff className="h-3.5 w-3.5 shrink-0" />
                {t('chat:modelLibrary.builtInModelsHidden')}
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-border/70 bg-background/70">
                {predefinedModels.map((option) => (
                  <div key={option.recordId ?? option.value} className="flex items-center gap-3 border-b border-border/60 px-3 py-2.5 last:border-b-0">
                    <LockKeyhole className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-foreground">{option.label}</p>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">{option.value}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
