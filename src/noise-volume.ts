import { Data3DTexture, LinearFilter, RepeatWrapping } from 'three/webgpu'
import {volume} from './detail/texture-data.js'

// Tileable noise at full or compact resolution. Pack octave bands, from broad billows to
// fine ridges. Each owner manages its own GPU lifetime.
export function noiseVolume(n:48|80=80) {
  const noise=volume(n)
  const texture=new Data3DTexture(noise,n,n,n)
  texture.wrapS=texture.wrapT=texture.wrapR=RepeatWrapping
  texture.minFilter=texture.magFilter=LinearFilter
  texture.needsUpdate=true
  return texture
}
