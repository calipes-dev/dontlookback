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
    decodeSpeedMult: 0.96,
    sprintSpeedMult: 1.0,
    rescueSpeedMult: 1.15,
    reviveSpeedMult: 1.55,
    skillName: 'Sanctuary Mend',
    skillDesc: 'Instantly heals +½ Heart to yourself AND nearby injured teammates within 15m.',
    skillCooldown: 26,
    passiveDesc: '+55% faster knockdown revives & team half-heart restoration.',
    appearanceDesc: 'White clinical coat, emerald cross cap & med-satchel',
  },
  decoder: {
    id: 'decoder',
    title: 'Decoder',
    codename: 'The Scribe',
    tag: 'OBJECTIVE',
    color: '#38bdf8',
    decodeSpeedMult: 1.35,
    sprintSpeedMult: 0.96,
    rescueSpeedMult: 0.95,
    reviveSpeedMult: 1.0,
    skillName: 'Sacred Focus',
    skillDesc: 'Surges +18% to nearest Shrine and boosts decode speed +45% for 9s.',
    skillCooldown: 30,
    passiveDesc: '+35% faster Shrine cleansing & Exit Gate decoding.',
    appearanceDesc: 'Navy scholar coat, cyan scarf, spectacles & glowing hip tome',
  },
  rescuer: {
    id: 'rescuer',
    title: 'Rescuer',
    codename: 'The Exorcist',
    tag: 'RESCUE',
    color: '#ef4444',
    decodeSpeedMult: 0.9,
    sprintSpeedMult: 1.04,
    rescueSpeedMult: 2.0,
    reviveSpeedMult: 1.85,
    skillName: 'Holy Intervention',
    skillDesc: 'Blinding prayer shockwave (12m) stuns the Entity for 3.0s for safe rescues.',
    skillCooldown: 32,
    passiveDesc: '2× faster Blood Chair rescues & rapid knockdown revives.',
    appearanceDesc: 'Charcoal exorcist coat, crimson mantle, brass lantern & iron cross',
  },
  support: {
    id: 'support',
    title: 'Support',
    codename: 'The Herald',
    tag: 'SPEED',
    color: '#f59e0b',
    decodeSpeedMult: 1.0,
    sprintSpeedMult: 1.05,
    rescueSpeedMult: 1.1,
    reviveSpeedMult: 1.1,
    skillName: 'Wind of Grace',
    skillDesc: 'Grants +34% movement speed for 7s to yourself AND all teammates within 17m.',
    skillCooldown: 24,
    passiveDesc: 'Team-wide speed surges & +6% passive aura speed for nearby allies.',
    appearanceDesc: 'Royal violet tunic, flowing amber-gold cape & wind chime',
  },
};

export const ROLE_ORDER: SurvivorRole[] = ['healer', 'decoder', 'rescuer', 'support'];
export const ROLE_LIST: RoleDefinition[] = ROLE_ORDER.map((id) => SURVIVOR_ROLES[id]);
