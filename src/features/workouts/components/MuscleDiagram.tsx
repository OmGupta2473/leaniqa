import type { WorkoutMuscle } from '../types';
import { getMuscleView, type MuscleView } from '../constants/muscleMapping';

export interface MuscleDiagramProps {
  muscle: WorkoutMuscle;
  secondary?: readonly WorkoutMuscle[];
  size?: number;
}

const PRIMARY_FILL = '#FF5C4D';
const NEUTRAL_FILL = 'rgba(255,255,255,0.12)';

type RegionDefinition = {
  id: WorkoutMuscle;
  view: MuscleView;
  d: string;
};

const FRONT_REGIONS: readonly RegionDefinition[] = [
  { id: 'upper_chest', view: 'front', d: 'M34 35 C39 31 46 31 50 36 L50 47 C43 45 38 43 34 40 Z M66 35 C61 31 54 31 50 36 L50 47 C57 45 62 43 66 40 Z' },
  { id: 'mid_chest', view: 'front', d: 'M34 41 C40 44 45 46 50 48 L50 59 C43 57 38 53 34 48 Z M66 41 C60 44 55 46 50 48 L50 59 C57 57 62 53 66 48 Z' },
  { id: 'lower_chest', view: 'front', d: 'M36 50 C41 55 46 58 50 60 L50 68 C43 66 38 62 35 57 Z M64 50 C59 55 54 58 50 60 L50 68 C57 66 62 62 65 57 Z' },
  { id: 'front_delts', view: 'front', d: 'M29 31 C25 34 23 39 24 45 C28 43 31 40 33 35 Z M71 31 C75 34 77 39 76 45 C72 43 69 40 67 35 Z' },
  { id: 'side_delts', view: 'front', d: 'M24 43 C20 47 18 54 19 60 C23 58 27 53 29 47 Z M76 43 C80 47 82 54 81 60 C77 58 73 53 71 47 Z' },
  { id: 'biceps', view: 'front', d: 'M21 58 C17 65 16 73 17 82 C21 80 24 76 26 68 Z M79 58 C83 65 84 73 83 82 C79 80 76 76 74 68 Z' },
  { id: 'forearms', view: 'front', d: 'M17 80 C14 88 14 97 16 108 C20 105 24 98 25 87 Z M83 80 C86 88 86 97 84 108 C80 105 76 98 75 87 Z' },
  { id: 'upper_abs', view: 'front', d: 'M43 64 C46 62 48 62 50 64 L50 79 C46 78 43 75 42 71 Z M57 64 C54 62 52 62 50 64 L50 79 C54 78 57 75 58 71 Z' },
  { id: 'lower_abs', view: 'front', d: 'M43 80 C46 79 48 80 50 82 L50 94 C46 93 43 90 42 86 Z M57 80 C54 79 52 80 50 82 L50 94 C54 93 57 90 58 86 Z' },
  { id: 'obliques', view: 'front', d: 'M36 62 C39 67 40 76 39 87 C36 82 34 73 34 67 Z M64 62 C61 67 60 76 61 87 C64 82 66 73 66 67 Z' },
  { id: 'core', view: 'front', d: 'M38 96 C42 100 46 102 50 102 C54 102 58 100 62 96 C60 103 55 108 50 109 C45 108 40 103 38 96 Z' },
  { id: 'quads', view: 'front', d: 'M36 108 C31 118 30 132 33 146 C38 141 42 132 43 119 Z M64 108 C69 118 70 132 67 146 C62 141 58 132 57 119 Z' },
  { id: 'adductors', view: 'front', d: 'M43 112 C46 119 47 131 46 145 C42 140 40 130 40 119 Z M57 112 C54 119 53 131 54 145 C58 140 60 130 60 119 Z' },
  { id: 'abductors', view: 'front', d: 'M30 112 C27 122 26 134 29 145 C33 139 35 129 35 118 Z M70 112 C73 122 74 134 71 145 C67 139 65 129 65 118 Z' },
];

const BACK_REGIONS: readonly RegionDefinition[] = [
  { id: 'lats', view: 'back', d: 'M34 43 C39 47 44 49 50 51 L50 72 C43 68 38 61 36 53 Z M66 43 C61 47 56 49 50 51 L50 72 C57 68 62 61 64 53 Z' },
  { id: 'mid_back', view: 'back', d: 'M43 31 C46 29 48 29 50 31 L50 67 C46 65 43 63 40 59 C41 48 42 39 43 31 Z M57 31 C54 29 52 29 50 31 L50 67 C54 65 57 63 60 59 C59 48 58 39 57 31 Z' },
  { id: 'traps', view: 'back', d: 'M36 27 C42 24 46 24 50 28 C54 24 58 24 64 27 C60 33 55 35 50 33 C45 35 40 33 36 27 Z' },
  { id: 'lower_back', view: 'back', d: 'M43 66 C46 69 48 69 50 68 L50 94 C46 92 43 88 42 82 Z M57 66 C54 69 52 69 50 68 L50 94 C54 92 57 88 58 82 Z' },
  { id: 'rear_delts', view: 'back', d: 'M29 31 C25 34 23 39 24 46 C28 44 32 40 34 35 Z M71 31 C75 34 77 39 76 46 C72 44 68 40 66 35 Z' },
  { id: 'triceps', view: 'back', d: 'M21 58 C17 65 16 73 17 82 C21 80 24 76 26 68 Z M79 58 C83 65 84 73 83 82 C79 80 76 76 74 68 Z' },
  { id: 'hamstrings', view: 'back', d: 'M35 108 C31 119 31 132 34 148 C39 142 42 130 43 116 Z M65 108 C69 119 69 132 66 148 C61 142 58 130 57 116 Z' },
  { id: 'glutes', view: 'back', d: 'M38 91 C42 88 46 89 50 94 C54 89 58 88 62 91 C64 102 58 109 50 110 C42 109 36 102 38 91 Z' },
  { id: 'calves', view: 'back', d: 'M34 146 C31 153 32 164 36 172 C40 168 43 158 42 148 Z M66 146 C69 153 68 164 64 172 C60 168 57 158 58 148 Z' },
];

export const MUSCLE_REGIONS: readonly RegionDefinition[] = [
  ...FRONT_REGIONS,
  ...BACK_REGIONS,
];

export function MuscleDiagram({
  muscle,
  secondary = [],
  size = 120,
}: MuscleDiagramProps) {
  const view = getMuscleView(muscle);
  const regions = MUSCLE_REGIONS.filter((region) => region.view === view);
  const secondarySet = new Set<WorkoutMuscle>(secondary);

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 100 180"
      className="wk-muscle-diagram"
      data-view={view}
    >
      <g opacity="1">
        <ellipse cx="50" cy="15" rx="10" ry="11" fill={NEUTRAL_FILL} />
        <path d="M40 25 C44 22 56 22 60 25 L66 31 C62 38 57 41 50 41 C43 41 38 38 34 31 Z" fill={NEUTRAL_FILL} />
        {view === 'front' ? (
          <>
            <path d="M33 31 C27 31 21 38 18 52 L16 62 C16 74 18 84 20 92 C24 94 29 91 31 86 L36 48 Z" fill={NEUTRAL_FILL} />
            <path d="M67 31 C73 31 79 38 82 52 L84 62 C84 74 82 84 80 92 C76 94 71 91 69 86 L64 48 Z" fill={NEUTRAL_FILL} />
            <path d="M34 48 C39 42 61 42 66 48 C68 65 66 88 62 108 C58 112 42 112 38 108 C34 88 32 65 34 48 Z" fill={NEUTRAL_FILL} />
            <path d="M38 107 C32 119 29 137 31 151 C36 154 41 151 43 145 C45 132 46 118 43 108 Z" fill={NEUTRAL_FILL} />
            <path d="M62 107 C68 119 71 137 69 151 C64 154 59 151 57 145 C55 132 54 118 57 108 Z" fill={NEUTRAL_FILL} />
            <path d="M31 149 C28 158 27 168 30 176 C34 178 40 175 43 169 L43 148 Z" fill={NEUTRAL_FILL} />
            <path d="M69 149 C72 158 73 168 70 176 C66 178 60 175 57 169 L57 148 Z" fill={NEUTRAL_FILL} />
          </>
        ) : (
          <>
            <path d="M33 31 C27 31 21 38 18 52 L16 62 C16 74 18 84 20 92 C24 94 29 91 31 86 L36 48 Z" fill={NEUTRAL_FILL} />
            <path d="M67 31 C73 31 79 38 82 52 L84 62 C84 74 82 84 80 92 C76 94 71 91 69 86 L64 48 Z" fill={NEUTRAL_FILL} />
            <path d="M34 48 C39 42 61 42 66 48 C68 65 66 88 62 108 C58 112 42 112 38 108 C34 88 32 65 34 48 Z" fill={NEUTRAL_FILL} />
            <path d="M38 107 C32 119 29 137 31 151 C36 154 41 151 43 145 C45 132 46 118 43 108 Z" fill={NEUTRAL_FILL} />
            <path d="M62 107 C68 119 71 137 69 151 C64 154 59 151 57 145 C55 132 54 118 57 108 Z" fill={NEUTRAL_FILL} />
            <path d="M31 149 C28 158 27 168 30 176 C34 178 40 175 43 169 L43 148 Z" fill={NEUTRAL_FILL} />
            <path d="M69 149 C72 158 73 168 70 176 C66 178 60 175 57 169 L57 148 Z" fill={NEUTRAL_FILL} />
          </>
        )}
      </g>
      {regions.map((region) => {
        const isPrimary = region.id === muscle;
        const isSecondary = secondarySet.has(region.id);
        const fill = isPrimary
          ? PRIMARY_FILL
          : isSecondary
            ? PRIMARY_FILL
            : NEUTRAL_FILL;
        const fillOpacity = isPrimary ? 1 : isSecondary ? 0.35 : 1;
        return (
          <path
            key={region.id}
            id={region.id}
            d={region.d}
            fill={fill}
            fillOpacity={fillOpacity}
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="0.7"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}
