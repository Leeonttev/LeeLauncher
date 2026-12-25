/** Рамка и порядок частей — как у искры (`SPARK`): голубая, нижняя, верхняя левая. Те же контуры — в public/splash.js. */
const PARTS = [
	"M45.79 17.24L45.79 40.28Q45.79 50 54.21 54.86L74.16 66.38M47.9 48.78L74.16 33.62M35.74 8.81L45.79 17.24L55.84 8.81M76.44 20.7L74.16 33.62L86.49 38.11M86.49 61.89L74.16 66.38L76.44 79.3",
	"M45.79 82.76L45.79 75.27C45.79 68.47 29.8 59.23 23.9 62.64L17.42 66.38M55.84 91.19L45.79 82.76L35.74 91.19M15.14 79.3L17.42 66.38L5.09 61.89",
	"M28.11 39.79L17.42 33.62M5.09 38.11L17.42 33.62L15.14 20.7",
];

/** Зимний знак вместо искры. */
export function Snowflake({ scale = 1 }: { scale?: number }) {
	return (
		<g
			transform={`scale(${scale})`}
			fill="none"
			stroke="currentColor"
			strokeWidth={10.21}
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			{PARTS.map((d, i) => (
				<path key={i} d={d} stroke={i === 0 ? "var(--brand)" : undefined} />
			))}
		</g>
	);
}
