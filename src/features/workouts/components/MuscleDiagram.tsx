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
  { id: 'upper_chest', view: 'front', d: 'M34 43 C38 39 44 38 50 43 L50 51 C44 50 38 48 33 45 Z M66 43 C62 39 56 38 50 43 L50 51 C56 50 62 48 67 45 Z' },
  { id: 'mid_chest', view: 'front', d: 'M33 46 C38 49 44 52 50 52 L50 63 C43 62 37 58 32 52 Z M67 46 C62 49 56 52 50 52 L50 63 C57 62 63 58 68 52 Z' },
  { id: 'lower_chest', view: 'front', d: 'M32 53 C37 58 43 62 50 64 L50 72 C43 71 36 67 32 61 Z M68 53 C63 58 57 62 50 64 L50 72 C57 71 64 67 68 61 Z' },
  { id: 'front_delts', view: 'front', d: 'M29 38 C25 40 22 45 21 51 C25 54 30 52 34 48 C35 43 34 40 29 38 Z M71 38 C75 40 78 45 79 51 C75 54 70 52 66 48 C65 43 66 40 71 38 Z' },
  { id: 'side_delts', view: 'front', d: 'M21 51 C17 55 15 62 16 70 C21 72 27 68 30 60 C29 55 26 52 21 51 Z M79 51 C83 55 85 62 84 70 C79 72 73 68 70 60 C71 55 74 52 79 51 Z' },
  { id: 'biceps', view: 'front', d: 'M17 70 C14 77 14 87 16 96 C20 98 24 93 26 84 C27 77 24 72 17 70 Z M83 70 C86 77 86 87 84 96 C80 98 76 93 74 84 C73 77 76 72 83 70 Z' },
  { id: 'forearms', view: 'front', d: 'M16 96 C13 104 13 114 16 124 C20 125 24 120 25 112 C26 105 23 100 16 96 Z M84 96 C87 104 87 114 84 124 C80 125 76 120 75 112 C74 105 77 100 84 96 Z' },
  { id: 'upper_abs', view: 'front', d: 'M43 72 C45 70 47 70 50 72 L50 83 C47 82 43 80 42 77 Z M57 72 C55 70 53 70 50 72 L50 83 C53 82 57 80 58 77 Z' },
  { id: 'lower_abs', view: 'front', d: 'M42 84 C45 82 47 82 50 84 L50 97 C47 96 43 94 41 90 Z M58 84 C55 82 53 82 50 84 L50 97 C53 96 57 94 59 90 Z' },
  { id: 'obliques', view: 'front', d: 'M33 63 C37 67 40 73 40 82 C40 90 38 97 35 103 C32 98 30 89 31 78 Z M67 63 C63 67 60 73 60 82 C60 90 62 97 65 103 C68 98 70 89 69 78 Z' },
  { id: 'core', view: 'front', d: 'M41 98 C44 101 47 103 50 103 C53 103 56 101 59 98 C58 106 54 111 50 112 C46 111 42 106 41 98 Z' },
  { id: 'quads', view: 'front', d: 'M38 112 C33 120 31 134 33 149 C37 153 43 150 45 141 C47 129 45 118 43 112 Z M62 112 C67 120 69 134 67 149 C63 153 57 150 55 141 C53 129 55 118 57 112 Z' },
  { id: 'adductors', view: 'front', d: 'M46 112 C48 121 49 133 47 150 C44 153 41 151 40 145 C40 132 42 120 46 112 Z M54 112 C52 121 51 133 53 150 C56 153 59 151 60 145 C60 132 58 120 54 112 Z' },
  { id: 'abductors', view: 'front', d: 'M32 112 C28 121 27 137 29 151 C32 153 36 151 38 147 C40 134 38 122 36 112 Z M68 112 C72 121 73 137 71 151 C68 153 64 151 62 147 C60 134 62 122 64 112 Z' },
];

const BACK_REGIONS: readonly RegionDefinition[] = [
  { id: 'lats', view: 'back', d: 'M33 48 C38 51 44 54 50 56 L50 78 C43 76 36 69 33 61 Z M67 48 C62 51 56 54 50 56 L50 78 C57 76 64 69 67 61 Z' },
  { id: 'mid_back', view: 'back', d: 'M42 38 C45 35 48 34 50 36 L50 68 C46 67 42 64 39 59 C40 50 41 43 42 38 Z M58 38 C55 35 52 34 50 36 L50 68 C54 67 58 64 61 59 C60 50 59 43 58 38 Z' },
  { id: 'traps', view: 'back', d: 'M35 29 C41 25 46 25 50 29 C54 25 59 25 65 29 C62 36 57 40 50 40 C43 40 38 36 35 29 Z' },
  { id: 'lower_back', view: 'back', d: 'M40 68 C43 72 47 74 50 74 C53 74 57 72 60 68 C59 82 55 92 50 98 C45 92 41 82 40 68 Z' },
  { id: 'rear_delts', view: 'back', d: 'M29 38 C25 40 22 45 21 52 C25 54 30 52 34 48 C35 43 34 40 29 38 Z M71 38 C75 40 78 45 79 52 C75 54 70 52 66 48 C65 43 66 40 71 38 Z' },
  { id: 'triceps', view: 'back', d: 'M17 70 C14 77 14 87 16 96 C20 98 24 93 26 84 C27 77 24 72 17 70 Z M83 70 C86 77 86 87 84 96 C80 98 76 93 74 84 C73 77 76 72 83 70 Z' },
  { id: 'hamstrings', view: 'back', d: 'M38 112 C33 121 31 135 34 149 C38 152 43 149 45 141 C47 129 45 118 43 112 Z M62 112 C67 121 69 135 66 149 C62 152 57 149 55 141 C53 129 55 118 57 112 Z' },
  { id: 'glutes', view: 'back', d: 'M38 98 C42 94 46 95 50 100 C54 95 58 94 62 98 C64 108 59 116 50 118 C41 116 36 108 38 98 Z' },
  { id: 'calves', view: 'back', d: 'M34 149 C31 156 31 168 35 176 C39 178 43 174 44 166 C45 158 43 153 40 149 Z M66 149 C69 156 69 168 65 176 C61 178 57 174 56 166 C55 158 57 153 60 149 Z' },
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
