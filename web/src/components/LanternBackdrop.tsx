// Adapted from SenUI's Lantern Rise (https://senui.app/components/lantern-rise/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import type { CSSProperties } from 'react';
import './lantern-backdrop.css';

/** A small integer hash, so every render places the lanterns the same way. */
export function lanternRandom(index: number, key: number): number {
	let hash = Math.imul(index + 1, 374761393) ^ Math.imul(key + 1, 668265263);
	hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
	return Math.round((((hash ^ (hash >>> 16)) >>> 0) / 4294967296) * 1000) / 1000;
}

const count = 18;

/** Lanterns variant: paper lanterns rising slowly through the band. */
export function LanternBackdrop() {
	return (
		<div className="lantern-field">
			{Array.from({ length: count }, (_, index) => {
				const size = 10 + lanternRandom(index, 1) * 16;
				const duration = 16 + lanternRandom(index, 2) * 16;
				return (
					<span
						key={index}
						className="lantern"
						style={{
							left: `${lanternRandom(index, 3) * 96 + 2}%`,
							width: `${size}px`,
							height: `${size * 1.3}px`,
							opacity: 0.45 + lanternRandom(index, 4) * 0.5,
							'--lantern-dx': `${(lanternRandom(index, 5) - 0.5) * 80}px`,
							'--lantern-hue': `${18 + lanternRandom(index, 7) * 26}`,
							animationDuration: `${duration}s`,
							animationDelay: `${-lanternRandom(index, 6) * duration}s`
						} as CSSProperties}
					/>
				);
			})}
		</div>
	);
}
