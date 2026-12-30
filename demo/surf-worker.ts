// Surf and Coast share the noise addon.
import {bayGrid} from './bay-bed'
import {ImprovedNoise} from 'three/addons/math/ImprovedNoise.js'
import {islandPositions} from './relief'
import {generators} from './terrain-worker'

generators.bay=bayGrid
generators.islands=()=>islandPositions(new ImprovedNoise())
