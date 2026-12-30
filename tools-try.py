import subprocess,time,sys,collections,os
from concurrent.futures import ThreadPoolExecutor
D=os.path.dirname(os.path.abspath(__file__)); END=time.time()+float(sys.argv[1]); N=int(sys.argv[2])
tick=r"aevalsrc='0.7*cos(PI*8000*mod(t\,0.5))*exp(-mod(t\,0.5)*8000)*gte(t\,0.4)':s=48000:d=6"
C={'tick.wav':['-f','lavfi','-i',tick,'-ac','2'],
'tick.mp4':['-f','lavfi','-i',"color=black:s=320x320:r=30:d=6,format=yuv420p,geq=lum='if(eq(mod(N,15),0),235,16)':cb=128:cr=128",'-f','lavfi','-i',tick,'-ac','2','-c:v','libx264','-c:a','aac','-b:a','256k'],
'voice.wav':['-f','lavfi','-i','sine=200:r=48000:d=2','-ac','2'],
'line.wav':['-f','lavfi','-i','sine=200:r=48000:d=1.5','-f','lavfi','-i','anoisesrc=r=48000:a=0.002:d=1.5:seed=1','-filter_complex',"[0]volume='between(t,0,0.5)+between(t,1,1.5)':eval=frame[a];[a][1]amix=normalize=0",'-ac','2']}
took=collections.defaultdict(list); hung=[]
def go(i):
    k=list(C)[i%4]; out=f'{D}/{i%N}-{k}'; n=0
    if time.time()>END: return
    t=time.time(); p=subprocess.Popen(['ffmpeg','-nostdin','-v','error','-y',*C[k],out],stderr=subprocess.PIPE)
    try: p.communicate(timeout=20); took[k].append(time.time()-t)
    except subprocess.TimeoutExpired:
        s=subprocess.run(['sample',str(p.pid),'1'],capture_output=True,text=True).stdout; hung.append((k,s)); p.kill()
with ThreadPoolExecutor(N) as e: list(e.map(go,range(200000)))
for k in C: print(k,len(took[k]),'runs, longest',round(max(took[k],default=0),1),'s; hung',sum(h[0]==k for h in hung))
if hung: s=hung[0][1]; i=s.find('Call graph'); print(hung[0][0]); print('\n'.join(l[:120] for l in s[i:].splitlines()[:60]))
