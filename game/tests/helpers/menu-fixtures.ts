import type { CharacterDef } from '../../assets/scripts/core/characters/roster';
import {
  getLocale,
  localizeCharacterField,
  t,
  type Locale,
} from '../../assets/scripts/core/i18n';

/** Subtitle under a Title-screen character row (single class vs. cycling through several). */
export function formatTitleCharacterDetail(
  character: CharacterDef,
  availableCount: number,
  locale: Locale = getLocale(),
): string {
  const subtitle = localizeCharacterField(character.id, 'subtitle', locale);
  if (availableCount <= 1) {
    return t('title.characterDetailSingle', { subtitle }, locale);
  }
  return t('title.characterDetailCycle', { subtitle }, locale);
}
