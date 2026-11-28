/**
 * Wires `Bootstrap` into `window.__yokai` (only when `?debug=1`).
 *
 * Split from bootstrap so run-flow does not grow with acceptance hooks; the
 * `placeholders`/`audio`/`anim` logic lives here too instead of being scattered through the class.
 */
import type { Node as CocosNode } from 'cc';
import { director, profiler } from 'cc';
import type { AudioManager } from './audio/audio-manager';
import type {
  DebugActionsSnapshot,
  DebugAnimationSnapshot,
  DebugAtmosphereSnapshot,
  DebugAttachmentStateSnapshot,
  DebugAudioSnapshot,
  DebugBossSnapshot,
  DebugCharacterSnapshot,
  DebugCharacterStatsSnapshot,
  DebugClassSkillSnapshot,
  DebugDoorSnapshot,
  DebugEnemySnapshot,
  DebugFpsSnapshot,
  DebugHubLifeSnapshot,
  DebugHubShopSnapshot,
  DebugHubSnapshot,
  DebugMenuBackdropSnapshot,
  DebugPlayerAttachmentSnapshot,
  DebugProvider,
  DebugScreenId,
  DebugSpecialSnapshot,
  DebugStateSnapshot,
  DebugStatus,
  DebugUiText,
  DebugVfxSnapshot,
  DebugXpSnapshot,
} from './debug-api';
import { installDebugApi } from './debug-api';
import { animationOfNode, collectAnimations, collectPlaceholders } from './debug-extras';
import type { DerivedStats } from '../core/skills/derived-stats';
import { SFX_BANK } from '../core/audio/sfx-bank';
import type { Vec2 } from '../core/math/vec2';
import type { DeathCause } from '../core/run/run-summary';
import type { ActiveRunSave } from '../core/save/run-save';

type Node = InstanceType<typeof CocosNode>;

export interface DebugWiringHost {
  readonly status: () => DebugStatus;
  readonly chapter: () => number;
  readonly room: () => number;
  readonly roomTotal: () => number;
  readonly killAll: () => number;
  readonly spawn: (role: string, elite?: boolean, at?: Vec2) => string;
  readonly stress: () => boolean;
  readonly fps: () => DebugFpsSnapshot;
  readonly godMode: (on: boolean) => boolean;
  readonly enemies: () => readonly DebugEnemySnapshot[];
  readonly bulletCount: () => number;
  readonly skillChoices: () => string[] | null;
  readonly pickSkill: (indexOrId: number | string) => boolean;
  readonly grantSkill: (id: string, stacks?: number) => number;
  readonly stats: () => DerivedStats;
  readonly boss: () => DebugBossSnapshot | null;
  readonly setBossHp: (fraction: number) => boolean;
  readonly startChapter: (chapter: number, seed?: number, ascension?: number) => Promise<boolean>;
  readonly loadRoom: (id: string) => Promise<boolean>;
  readonly screen: () => DebugScreenId;
  readonly save: () => unknown;
  readonly setGold: (gold: number) => boolean;
  readonly markChapterCleared: (chapter: number) => boolean;
  readonly uiText: () => readonly DebugUiText[];
  readonly skillPreview: (ids: readonly string[]) => Promise<boolean>;
  readonly closeSkillPreview: () => boolean;
  readonly roomRoot: () => Node | null;
  readonly actorLayer: () => Node | null;
  readonly bulletLayer: () => Node | null;
  readonly fxLayer: () => Node | null;
  readonly uiRoot: () => Node | null;
  readonly audioManager: () => AudioManager | null;
  readonly setEffects: (mode: 'full' | 'reduced') => boolean;
  readonly vfx: () => DebugVfxSnapshot;
  readonly atmosphere: () => DebugAtmosphereSnapshot;
  readonly menuBackdrop: () => DebugMenuBackdropSnapshot | null;
  readonly doors: () => DebugDoorSnapshot;
  readonly takeDoor: (index: number) => boolean;
  readonly special: () => DebugSpecialSnapshot;
  readonly useSpecial: () => boolean;
  readonly character: () => DebugCharacterSnapshot;
  readonly selectCharacter: (id: string) => boolean;
  readonly unlockAllCharacters: () => string[];
  readonly playerAttachment: () => DebugPlayerAttachmentSnapshot | null;
  readonly attachmentState: () => DebugAttachmentStateSnapshot;
  readonly characterStats: () => DebugCharacterStatsSnapshot | null;
  readonly setAttachmentHidden: (hidden: boolean) => boolean;
  readonly hideAttachmentForSkill: (skillId: string) => boolean;
  readonly showAttachmentForSkill: (skillId: string) => boolean;
  readonly xp: () => DebugXpSnapshot;
  readonly grantXp: (amount: number) => DebugXpSnapshot;
  readonly rerollSkill: () => boolean;
  readonly playerIframeMs: () => number;
  readonly dash: () => boolean;
  readonly activeSkill: () => boolean;
  readonly actions: () => DebugActionsSnapshot;
  readonly classSkillState: () => DebugClassSkillSnapshot;
  readonly triggerEvolution: (id?: string) => string | null;
  readonly state: () => DebugStateSnapshot;
  readonly runSave: () => ActiveRunSave | null;
  readonly setAscension: (tier: number) => number;
  readonly unlockAllAscensions: () => number[];
  readonly triggerDeath: (cause?: DeathCause) => boolean;
  readonly continueRun: () => Promise<boolean>;
  readonly continueEndless: () => Promise<boolean>;
  readonly setMusicVolume: (volume: number) => number;
  readonly setSfxVolume: (volume: number) => number;
  readonly setMusicDucked: (ducked: boolean) => boolean;
  /** M21 #91: teleport the village-hub player; omitted when the hub is not wired. */
  readonly hubTeleport?: (x: number, y: number) => boolean;
  /** M21 #91: dispatch the nearest hub interactable. */
  readonly hubInteract?: () => boolean;
  /** M21 #92: live Village Life snapshot (`null` outside the hub). */
  readonly hubLife?: () => DebugHubLifeSnapshot | null;
  /** M21 #93: the Shop Interior visit (`null` outside the hub). */
  readonly hubShop?: () => DebugHubShopSnapshot | null;
  /** M21 #92: advance/close the open DialogBox. */
  readonly hubAdvance?: () => boolean;
  /** M21 #94: live village snapshot (body/attachment, quick bar, codex, music cue). */
  readonly hubSnapshot?: () => DebugHubSnapshot | null;
  /** M21 #94: trigger a quick-access shortcut by id. */
  readonly hubQuick?: (item: string) => boolean;
}

/** Nodes of the whole scene, recursively — proves the menu backdrop leaves nothing behind. */
function countNodes(node: Node): number {
  let total = 1;
  for (const child of node.children) total += countNodes(child);
  return total;
}

/** Install the API if the URL has `?debug=1`; returns `true` when installed. */
export function installDebugWiring(host: DebugWiringHost): boolean {
  const provider: DebugProvider = {
    status: host.status,
    chapter: host.chapter,
    room: host.room,
    roomTotal: host.roomTotal,
    killAll: host.killAll,
    spawn: host.spawn,
    stress: host.stress,
    fps: host.fps,
    engineStats: (on: boolean): boolean => {
      try {
        if (on) profiler.showStats();
        else profiler.hideStats();
        return on;
      } catch {
        return false;
      }
    },
    godMode: host.godMode,
    enemies: host.enemies,
    bulletCount: host.bulletCount,
    skillChoices: host.skillChoices,
    pickSkill: host.pickSkill,
    grantSkill: host.grantSkill,
    stats: host.stats,
    boss: host.boss,
    setBossHp: host.setBossHp,
    startChapter: host.startChapter,
    loadRoom: host.loadRoom,
    screen: host.screen,
    save: host.save,
    setGold: host.setGold,
    markChapterCleared: host.markChapterCleared,
    uiText: host.uiText,
    skillPreview: host.skillPreview,
    closeSkillPreview: host.closeSkillPreview,
    placeholders: () =>
      collectPlaceholders([
        host.roomRoot(),
        host.actorLayer(),
        host.bulletLayer(),
        host.fxLayer(),
        host.uiRoot(),
      ]),
    audio: (): DebugAudioSnapshot =>
      host.audioManager()?.snapshot() ?? {
        unlocked: false,
        volume: 0,
        musicVolume: 0,
        sfxVolume: 0,
        musicGain: 0,
        sfxGain: 0,
        ducked: false,
        duckFactor: 1,
        music: null,
        lastSfx: [],
        bank: SFX_BANK,
        lastClips: [],
      },
    anim: (nodeName?: string): string | DebugAnimationSnapshot | null =>
      nodeName === undefined
        ? collectAnimations(host.actorLayer())
        : animationOfNode(host.actorLayer(), nodeName),
    setEffects: host.setEffects,
    vfx: host.vfx,
    atmosphere: host.atmosphere,
    menuBackdrop: host.menuBackdrop,
    doors: host.doors,
    takeDoor: host.takeDoor,
    special: host.special,
    useSpecial: host.useSpecial,
    character: host.character,
    selectCharacter: host.selectCharacter,
    unlockAllCharacters: host.unlockAllCharacters,
    playerAttachment: host.playerAttachment,
    attachmentState: host.attachmentState,
    characterStats: host.characterStats,
    setAttachmentHidden: host.setAttachmentHidden,
    hideAttachmentForSkill: host.hideAttachmentForSkill,
    showAttachmentForSkill: host.showAttachmentForSkill,
    xp: host.xp,
    grantXp: host.grantXp,
    rerollSkill: host.rerollSkill,
    playerIframeMs: host.playerIframeMs,
    dash: host.dash,
    activeSkill: host.activeSkill,
    actions: host.actions,
    classSkillState: host.classSkillState,
    triggerEvolution: host.triggerEvolution,
    state: host.state,
    runSave: host.runSave,
    setAscension: host.setAscension,
    unlockAllAscensions: host.unlockAllAscensions,
    triggerDeath: host.triggerDeath,
    continueRun: host.continueRun,
    continueEndless: host.continueEndless,
    setMusicVolume: host.setMusicVolume,
    setSfxVolume: host.setSfxVolume,
    setMusicDucked: host.setMusicDucked,
    hubTeleport: host.hubTeleport,
    hubInteract: host.hubInteract,
    hubLife: host.hubLife,
    hubShop: host.hubShop,
    hubAdvance: host.hubAdvance,
    hubSnapshot: host.hubSnapshot,
    hubQuick: host.hubQuick,
    nodeCount: () => {
      const scene: Node | null = director.getScene() as Node | null;
      return scene === null ? 0 : countNodes(scene);
    },
  };

  return installDebugApi(provider);
}
