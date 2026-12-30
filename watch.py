import subprocess,time
seen=set()
for _ in range(150):
    time.sleep(5)
    for l in subprocess.run(['ps','-axo','pid=,etime=,time=,stat=,command='],capture_output=True,text=True).stdout.splitlines():
        p,e,c,s,cmd=(l.split(None,4)+['']*5)[:5]
        m=e.replace('-',':').split(':'); sec=int(m[-1])+60*int(m[-2])
        if p in seen or sec<30 or not (cmd.startswith('ffmpeg') or 'picture-and-sound' in cmd and sec>100): continue
        seen.add(p); print('STUCK',l[:700],flush=True)
        t=subprocess.run(['sample',p,'1'],capture_output=True,text=True).stdout; i=t.find('Call graph'); print('\n'.join(x[:130] for x in t[i:].splitlines()[:90]),flush=True)
        print('ffmpeg running:',subprocess.run(['pgrep','-fl','ffmpeg'],capture_output=True,text=True).stdout[:2500],flush=True)
