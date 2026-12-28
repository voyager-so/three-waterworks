/** Avoid queuing an entire slow-motion sequence on a software adapter.
 * Fence simulation submissions only. Rendering an intermediate frame could
 * advance a history texture and would change the comparison. */
export async function stepCapture(count:number, step:()=>void, draw:()=>void, fence:()=>Promise<void>,sync?:()=>Promise<void>){
  if(!Number.isSafeInteger(count)||count<0)throw RangeError('Expected nonnegative tick count')
  for(let i=0;i<count;i++){
    // A delayed rigid body samples once per simulation frame during capture.
    step()
    if(sync)await sync()
    if((i+1)%4===0&&i+1<count)await fence()
  }
  draw()
  await fence()
}
