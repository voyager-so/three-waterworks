// Only Surf needs the noise addon. Keep Three out of the other workers.
import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js'
import {islandPositions} from './relief'
import {generators} from './terrain-worker'

generators.islands=()=>islandPositions(new ImprovedNoise())
