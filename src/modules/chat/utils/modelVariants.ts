/**
 * Copies of one Claude custom model share the name the gateway knows and differ
 * after a `#`, which the server drops before sending (`stripModelVariant` in
 * server/modules/providers/services/custom-model-endpoint.ts).
 */
export const sentModelId = (modelId: string): string => modelId.split('#', 1)[0].trim();

/** The first free `<name>#2`, `<name>#3`, … for a copy of `modelId`. */
export function nextModelVariantId(modelId: string, takenIds: string[]): string {
  const name = sentModelId(modelId);
  let number = 2;
  while (takenIds.includes(`${name}#${number}`)) {
    number += 1;
  }
  return `${name}#${number}`;
}
