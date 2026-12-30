import { SurvivorRole } from './types.js';

export interface RoleDefinition {
  id: SurvivorRole;
  title: string;
  codename: string;
  tag: string;
  color: string;
  decodeSpeedMult: number;
  sprintSpeedMult: number;
  rescueSpeedMult: number;
  reviveSpeedMult: number;
  skillName: string;
  skillDesc: string;
  skillCooldown: number; // seconds
  passiveDesc: string;
  appearanceDesc: string;
}

export const SURVIVOR_ROLES: Record<SurvivorRole, RoleDefinition> = {
  healer: {
    id: 'healer',
    title: 'Healer',
    codename: 'The Nurse',
    tag: 'SUSTAIN',
    color: '#10b981',
    decodeSpeedMult: 0.94,
    sprintSpeedMult: 1.0,
    rescueSpeedMult: 1.15,
    reviveSpeedMult: 1.5,
    skillName: 'Sanctuary Mend',
    skillDesc: 'Instantly heals +½ Heart to yourself AND nearby injured teammates within 14m.',
    skillCooldown: 36,
    passiveDesc: '+50% faster knockdown revives & team half-heart restoration.',
    appearanceDesc: 'White clinical coat, emerald cross cap & med-satchel',
  },
  decoder: {
    id: 'decoder',
    title: 'Decoder',
    codename: 'The Scribe',
    tag: 'OBJECTIVE',
    color: '#38bdf8',
    decodeSpeedMult: 1.24,
    sprintSpeedMult: 0.96,
    rescueSpeedMult: 0.92,
    reviveSpeedMult: 0.98,
    skillName: 'Sacred Focus',
    skillDesc: 'Surges +12% to nearest Shrine and boosts decode speed +35% for 8s.',
    skillCooldown: 40,
    passiveDesc: '+24% faster Shrine cleansing & Exit Gate decoding.',
    appearanceDesc: 'Navy scholar coat, cyan scarf, spectacles & glowing hip tome',
  },
  rescuer: {
    id: 'rescuer',
    title: 'Rescuer',
    codename: 'The Exorcist',
    tag: 'RESCUE',
    color: '#ef4444',
    decodeSpeedMult: 0.88,
    sprintSpeedMult: 1.03,
    rescueSpeedMult: 1.85,
    reviveSpeedMult: 1.7,
    skillName: 'Holy Intervention',
    skillDesc: 'Blinding prayer shockwave (11m) stuns the Entity for 2.4s for clutch rescues.',
    skillCooldown: 42,
    passiveDesc: '1.85× faster Blood Chair rescues & rapid knockdown revives.',
    appearanceDesc: 'Charcoal exorcist coat, crimson mantle, brass lantern & iron cross',
  },
  support: {
    id: 'support',
    title: 'Support',
    codename: 'The Herald',
    tag: 'SPEED',
    color: '#f59e0b',
    decodeSpeedMult: 0.98,
    sprintSpeedMult: 1.04,
    rescueSpeedMult: 1.08,
    reviveSpeedMult: 1.08,
    skillName: 'Wind of Grace',
    skillDesc: 'Grants +26% movement speed for 6s to yourself AND teammates within 15m.',
    skillCooldown: 34,
    passiveDesc: 'Team-wide speed surges & +5% passive aura speed for nearby allies.',
    appearanceDesc: 'Royal violet tunic, flowing amber-gold cape & wind chime',
  },
};

export const ROLE_ORDER: SurvivorRole[] = ['healer', 'decoder', 'rescuer', 'support'];
export const ROLE_LIST: RoleDefinition[] = ROLE_ORDER.map((id) => SURVIVOR_ROLES[id]);
