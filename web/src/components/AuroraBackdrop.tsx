// Adapted from SenUI's Aurora (https://senui.app/components/aurora/).
// MIT License, Copyright (c) 2026 Nguyễn Văn Rin. See THIRD_PARTY_NOTICES.md.
import { useEffect, useRef } from 'react';
import './aurora-backdrop.css';

const vertex = '#version 300 es\nvoid main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0,1);}';

// Light only: the page shows through. The time dependence is all sin/cos of T, so it loops.
const fragment = `#version 300 es
precision highp float;
uniform vec2 R,K;uniform float T,B,I;uniform vec3 C[6];uniform int N;out vec4 o;
float h(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
vec3 pal(float x){float y=clamp(x,0.,1.)*float(N-1);int i=min(int(y),N-2);return mix(C[i],C[i+1],y-float(i));}
void main(){
vec2 u=gl_FragCoord.xy/R,w=vec2(cos(T),sin(T));float x=u.x*R.x/R.y;vec3 L=vec3(0);
for(int k=0;k<5;k++){
float f=float(k);if(f>=B)break;
float s=f*1.7+K.x,t=B>1.?f/(B-1.):.5;
float c=.24+.38*t+.09*sin(x*1.2+T+s)+.05*sin(x*2.7-2.*T+s*1.9)+.14*(n(vec2(x*.9+s,f*4.)+w*.6)-.5);
float d=u.y-c;
float e=d<0.?exp(-d*d*600.):exp(-d*(4.5+3.*t));
float r=.3+.7*n(vec2(x*24.+s*9.+1.3*w.x,f*7.+1.3*w.y));
float m=smoothstep(.15,.85,n(vec2(x*.8-s,f*3.+K.y)+w*.45));
L+=pal(t*.75+max(d,0.)*1.3)*e*r*m*(.6+.4*t);}
L*=I*smoothstep(0.,.2,u.y)*(1.-smoothstep(.75,1.,u.y));
vec3 s=pow(clamp(L,0.,1.),vec3(.4545));
s=clamp(s+(h(gl_FragCoord.xy+T*61.)-.5)/255.,0.,1.);
o=vec4(s,max(s.r,max(s.g,s.b)));}`;

/** Seconds in one cycle of the drift, at speed 1. */
const loop = 24;
/** One thin band, so the light stays a line behind the header, not a wall. */
const bands = 1;
/** The light's brightness: SenUI's intensity, 1 at full. */
const intensity = 0.4;
/** Multiplies the drift: below 1 is slower. */
const speed = 0.7;
const seed = 1;

function reducedMotion(): boolean {
	return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The light's colours, from the stylesheet's custom properties, so a theme can change them. */
function auroraColours(host: HTMLElement): string[] {
	const style = getComputedStyle(host);
	return [1, 2, 3, 4, 5, 6].map((index) => style.getPropertyValue(`--aurora-${index}`).trim()).filter(Boolean);
}

/** Runs the shader over a canvas in `host`. Returns null without WebGL2, so the CSS glow stays. */
function runAurora(host: HTMLElement, glow: HTMLElement) {
	if (typeof WebGL2RenderingContext === 'undefined' || typeof ResizeObserver === 'undefined') return null;
	const canvas = document.createElement('canvas');
	canvas.className = 'aurora-canvas';
	const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' });
	if (!gl) return null;
	const lose = () => gl.getExtension('WEBGL_lose_context')?.loseContext();
	const program = gl.createProgram();
	if (!program) return null;
	for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
		const shader = gl.createShader(kind);
		if (!shader) return null;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		gl.attachShader(program, shader);
	}
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		lose();
		return null;
	}
	gl.useProgram(program);
	host.appendChild(canvas);
	const locations = new Map<string, WebGLUniformLocation | null>();
	const uniform = (name: string) => {
		if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
		return locations.get(name) ?? null;
	};
	const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
	const still = reducedMotion();
	let frame = 0, last = 0, clock = 0, seen = true, lost = false;

	// A colour string becomes linear RGB through a one-pixel canvas, so any CSS colour works.
	const loadColours = () => {
		const list = auroraColours(host).slice(0, 6);
		if (list.length < 2 || !pixel) return;
		const values = new Float32Array(18);
		list.forEach((colour, index) => {
			pixel.clearRect(0, 0, 1, 1);
			pixel.fillStyle = colour;
			pixel.fillRect(0, 0, 1, 1);
			const data = pixel.getImageData(0, 0, 1, 1).data;
			for (let channel = 0; channel < 3; channel += 1) values[index * 3 + channel] = (data[channel] / 255) ** 2.2;
		});
		gl.uniform3fv(uniform('C'), values);
		gl.uniform1i(uniform('N'), list.length);
	};
	const draw = () => {
		gl.uniform2f(uniform('R'), canvas.width, canvas.height);
		gl.uniform1f(uniform('T'), (((clock / loop) % 1) + 1) % 1 * 6.2831853);
		gl.uniform2f(uniform('K'), ((seed * 0.618034) % 1) * 61, ((seed * 0.754878) % 1) * 47);
		gl.uniform1f(uniform('B'), bands);
		gl.uniform1f(uniform('I'), intensity);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		canvas.dataset.shown = '';
		glow.dataset.hidden = '';
	};
	const tick = (ms: number) => {
		frame = 0;
		if (lost) return;
		if (last) clock += Math.min(0.1, (ms - last) / 1000) * speed;
		last = ms;
		draw();
		if (seen && !still) frame = requestAnimationFrame(tick);
		else last = 0;
	};
	const kick = () => {
		if (lost) return;
		if (still) draw();
		else if (!frame) frame = requestAnimationFrame(tick);
	};
	const resize = new ResizeObserver(() => {
		const width = host.clientWidth, height = host.clientHeight;
		const density = Math.min(2, window.devicePixelRatio || 1, Math.sqrt(6e6 / Math.max(1, width * height)));
		canvas.width = Math.max(1, Math.round(width * density));
		canvas.height = Math.max(1, Math.round(height * density));
		gl.viewport(0, 0, canvas.width, canvas.height);
		if (!lost) draw();
	});
	const visible = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
		seen = entry.isIntersecting;
		if (seen) kick();
	});
	// A theme switch changes the custom properties, so the light takes the new colours.
	const theme = new MutationObserver(() => {
		loadColours();
		if (still) draw();
	});
	const onLost = () => {
		lost = true;
		delete canvas.dataset.shown;
		delete glow.dataset.hidden;
	};
	canvas.addEventListener('webglcontextlost', onLost);
	loadColours();
	resize.observe(host);
	visible?.observe(host);
	theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });
	kick();
	return () => {
		lost = true;
		cancelAnimationFrame(frame);
		resize.disconnect();
		visible?.disconnect();
		theme.disconnect();
		canvas.removeEventListener('webglcontextlost', onLost);
		lose();
		canvas.remove();
	};
}

/** Aurora variant: one thin band of dusk light drifting slowly across the band. */
export function AuroraBackdrop() {
	const host = useRef<HTMLDivElement>(null);
	const glow = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!host.current || !glow.current) return;
		return runAurora(host.current, glow.current) ?? undefined;
	}, []);
	return (
		<div className="aurora-field">
			<div ref={glow} className="aurora-glow" />
			<div ref={host} className="aurora-light" />
		</div>
	);
}
