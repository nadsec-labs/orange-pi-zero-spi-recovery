import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const C={ink:'#192c3c',muted:'#506576',paper:'#f8fafc',white:'#ffffff',line:'#9aaebc',blue:'#285b87',pale:'#eaf2f8',amber:'#b7791f',amberP:'#fff2d6',teal:'#146f68',tealP:'#e0f4ee',grey:'#e6ebef',red:'#a44640'};
const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
let body=[];
const add=s=>body.push(s);
function tx(x,y,s,{size=19,weight=400,color=C.ink,anchor='start',mono=false}={}){add('<text x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="'+weight+'" fill="'+color+'" text-anchor="'+anchor+'" font-family="'+(mono?'Consolas, monospace':'Arial, Helvetica, sans-serif')+'">'+esc(s)+'</text>')}
function rect(x,y,w,h,fill=C.white,stroke=C.line,r=10,sw=1.5){add('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'" stroke="'+stroke+'" stroke-width="'+sw+'"/>')}
function line(points,color=C.blue,arrow=true,dashed=false,width=2.2){add('<polyline points="'+points.map(p=>p.join(',')).join(' ')+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-linejoin="round" stroke-linecap="round"'+(arrow?' marker-end="url(#arrow)"':'')+(dashed?' stroke-dasharray="7 6"':'')+'/>')}
function box(x,y,w,h,heading,detail='',fill=C.white,stroke=C.line){rect(x,y,w,h,fill,stroke);tx(x+w/2,y+(detail?28:h/2+6),heading,{anchor:'middle',weight:700,size:19});if(detail)tx(x+w/2,y+51,detail,{anchor:'middle',size:15,color:C.muted})}
function begin(n,title,subtitle){body=[];tx(36,37,'NADSEC LABS  /  EMBEDDED SYSTEMS  /  '+n,{size:15,weight:700,color:C.blue});tx(36,76,title,{size:31,weight:700});tx(36,103,subtitle,{size:17,color:C.muted});line([[36,120],[1084,120]],C.line,false,false,1)}
function save(file,h,desc){const svg='<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="'+h+'" viewBox="0 0 1120 '+h+'" role="img"><title>'+esc(desc)+'</title><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto" markerUnits="strokeWidth"><path d="M0 0 L8 4 L0 8 z" fill="#285b87"/></marker></defs><rect width="1120" height="'+h+'" fill="'+C.paper+'"/>'+body.join('\n')+'</svg>\n';fs.writeFileSync(path.join(root,file),svg)}
// 1. Board interconnect.
begin('01','Orange Pi Zero | functional architecture','Allwinner H2+ / shared sun8i devices; functional interconnect, not PCB routing');
rect(36,146,700,682,C.white,C.blue,13,2);
tx(60,178,'SUN8I SoC',{size:20,weight:700,color:C.blue});
box(65,200,194,71,'BootROM','immutable',C.pale);
box(270,200,190,71,'SPL / SRAM','early execution',C.amberP);
box(471,200,238,71,'Cortex-A7 / DDR','DRAM initialization',C.tealP);
line([[259,235],[270,235]]);line([[460,235],[471,235]]);
box(780,203,304,68,'External DDR','512 MiB detected',C.tealP);
line([[709,235],[780,235]]);
for(const [i,name,desc,target,tDetail] of [[0,'SPI0','0x01c68000','SPI NOR / CS0','MX25L1606E · 2 MiB'],[1,'MMC0','4-bit SD interface','microSD','external OS / recovery target'],[2,'MMC1','SDIO','XR819','Wi-Fi device in DTS'],[3,'UART0','115200 baud','UART console','independent diagnostics'],[4,'GPIO PA17','active high','Red status LED','SPL status indication']]){
 const y=290+i*62;rect(65,y,644,50,C.pale,C.line,6);tx(80,y+31,name,{weight:700});tx(280,y+31,desc,{size:16,mono:true,color:C.muted});rect(780,y,304,50,C.white,C.line,6);tx(795,y+21,target,{size:18,weight:700});tx(795,y+40,tDetail,{size:14,color:C.muted});line([[709,y+25],[780,y+25]]);
}
box(65,608,185,64,'MUSB','0x01c19000',C.tealP);box(263,608,185,64,'EHCI0 / OHCI0','host controllers',C.amberP);
box(513,608,196,64,'USB PHY 0','shared resource',C.amberP);
line([[157,672],[157,690],[501,690],[501,640],[513,640]]);line([[448,640],[513,640]]);
box(780,608,304,64,'OTG / device','USB serial path',C.tealP);line([[709,640],[780,640]]);
box(65,737,383,60,'EHCI1 / OHCI1','host controllers',C.pale);box(513,737,196,60,'USB PHY 1','separate resource',C.pale);line([[448,767],[513,767]]);box(780,737,304,60,'USB host','external storage path',C.pale);line([[709,767],[780,767]]);
tx(36,856,'Basis: upstream board DTS + compiled DTB analysis; no PCB-level measurement.',{size:15,color:C.muted});
save('01-board-architecture.svg',883,'Orange Pi Zero functional hardware diagram');
// 2. Boot flow.
begin('02','Two-stage boot selection','BootROM chooses the loader; U-Boot chooses the operating-system target.');
box(405,146,310,65,'Power on / BootROM','select a valid boot image',C.pale);
line([[560,211],[560,231],[210,231],[210,253]]);line([[560,231],[846,231],[846,253]]);
box(58,253,304,68,'SD loader selected','if recognized before SPI',C.grey);
box(694,253,304,68,'SPI-resident SPL','DDR initialization',C.amberP);
line([[210,321],[210,363]]);box(58,363,304,68,'Existing SD boot chain','custom SPI menu bypassed',C.grey);
line([[846,321],[846,363]]);box(694,363,304,68,'U-Boot menu10','persistent boot policy',C.amberP);
line([[846,431],[846,468],[195,468],[195,504]]);line([[846,468],[535,468],[535,504]]);line([[846,468],[875,468],[875,504]]);
box(50,504,290,70,'SD system','external Linux',C.pale);box(390,504,290,70,'USB system','candidate boot target',C.pale);box(730,504,290,70,'SPI toolbox','zImage + DTB',C.tealP);
line([[875,574],[875,606]]);box(730,606,290,70,'RAM-resident Linux','UART + gadget session',C.tealP);
tx(36,711,'SPI bootstrap and toolbox boot observed; external boot variants require separate qualification.',{size:15,color:C.muted});
save('02-boot-chain.svg',735,'BootROM and U-Boot boot chain');
// 3. Exact proportional SPI plan.
begin('03','2 MiB SPI NOR | split kernel layout','Physical flash windows are sector-aligned; the DTB subwindow is not an erase partition.');
const x=40,w=1040,y=190,h=102,scale=w/2097152;
const seg=[['U',589824,C.pale,'576 KiB'],['T',393216,C.tealP,'384 KiB'],['ENV',65536,C.amberP,'64 KiB'],['B',1048576,C.pale,'1024 KiB']];let pos=0;
for(const [label,n,fill,caption] of seg){const s=x+pos*scale,ww=n*scale;rect(s,y,ww,h,fill,C.ink,0,1.3);if(ww>90){tx(s+ww/2,y+41,label,{anchor:'middle',weight:700,size:24});tx(s+ww/2,y+70,caption,{anchor:'middle',size:17})}pos+=n}
const boundaries=[0,0x90000,0xf0000,0x100000,0x200000];for(const [i,b] of boundaries.entries()){const xx=x+b*scale;line([[xx,y-10],[xx,y]],C.ink,false);if(i!==2&&i!==3)tx(xx,y-17,'0x'+b.toString(16).padStart(6,'0').toUpperCase(),{mono:true,size:15,anchor:i===0?'start':i===4?'end':'middle'});}
const en=x+0xf0000*scale;line([[en+16,y+h],[en+16,321],[en-85,321]],C.amber,false);tx(en-90,326,'ENV 0x0F0000–0x100000 · 64 KiB',{size:15,anchor:'end',color:C.amber,weight:700});
tx(40,358,'B REGION — logical read windows (magnified, 1 MiB)',{weight:700,size:17});
const bw=1040;const be=[['Kernel continuation',954368,C.tealP],['DTB',30720,C.amberP],['Slack',63488,C.grey]];pos=0;for(const [label,n,fill] of be){const s=x+pos*bw/1048576,ww=n*bw/1048576;rect(s,381,ww,64,fill,C.ink,0,1.2);if(label==='Kernel continuation')tx(s+ww/2,419,'Kernel continuation · 932 KiB',{anchor:'middle',weight:700,size:18});pos+=n}
const dt=x+954368*bw/1048576;line([[dt+15,445],[dt+15,475],[815,475]],C.amber,false);tx(810,480,'DTB: 0x1E9000, 30 KiB',{anchor:'end',size:15,weight:700,color:C.amber});
tx(40,525,'DRAM — contiguous zImage read span', {weight:700,size:17});
const rw=870,k1=rw*393216/1347584;rect(40,548,k1,73,C.tealP,C.ink,0);rect(40+k1,548,rw-k1,73,C.pale,C.ink,0);
tx(40+k1/2,579,'T · 393,216 B',{anchor:'middle',weight:700});tx(40+k1+(rw-k1)/2,579,'B prefix · 954,368 B',{anchor:'middle',weight:700});
for(const [xx,s,anchor] of [[40,'0x42000000','start'],[40+k1,'0x42060000','middle'],[910,'0x42149000','end']])tx(xx,647,s,{size:15,mono:true,anchor});
rect(942,548,138,73,C.amberP,C.amber,7);tx(1011,579,'DTB',{anchor:'middle',weight:700});tx(1011,602,'0x49000000',{anchor:'middle',size:14,mono:true});
tx(40,683,'Read capacity: 1,347,584 bytes. U-Boot preserves ENV by reading the two disjoint kernel ranges.',{size:15,color:C.muted});
save('03-spi-memory-map.svg',708,'Proportional SPI image layout and DRAM reasssembly');
// 4. Runtime process topology.
begin('04','Recovery Linux runtime','Built-in initramfs; no external root filesystem or kernel modules.');
box(400,146,320,70,'PID 1: /init','BusyBox shell',C.pale);
line([[560,216],[560,245],[170,245],[170,270]]);line([[560,245],[430,245],[430,270]]);line([[560,245],[690,245],[690,270]]);line([[560,245],[950,245],[950,270]]);
box(45,270,250,74,'Virtual filesystems','proc / sysfs / devtmpfs',C.pale);
box(305,270,250,74,'UART menu','/dev/console',C.tealP);
box(565,270,250,74,'UDC monitor','/sys/class/udc',C.amberP);
box(825,270,250,74,'ACM terminal loop','wait for /dev/ttyGS0',C.tealP);
line([[690,344],[690,378],[430,378],[430,344]],C.blue,true,true);
line([[430,344],[430,418],[560,418],[560,431]]);line([[950,344],[950,418],[560,418],[560,431]]);
box(360,431,400,70,'Maintenance menu','shared operation lock',C.pale);
tx(36,536,'UART is the independent diagnostic path. UDC state does not establish terminal data integrity.',{size:15,color:C.muted});
save('04-linux-runtime.svg',560,'Runtime services and the two terminal sessions');
// 5. USB role arbitration.
begin('05','USB PHY ownership | compiled DTB and Kconfig','Both kernel role mode and host-controller status changed from menu12 to menu13.');
for(const [x0,rev,role,final] of [[36,'menu12','MUSB dual-role build',false],[576,'menu13','MUSB peripheral-only build',true]]){
 rect(x0,147,508,451,C.white,C.line,12);tx(x0+20,180,rev,{size:23,weight:700,color:final?C.teal:C.amber});tx(x0+20,205,role,{size:17,color:C.muted});
 for(const [i,label,addr] of [[0,'MUSB','0x01c19000'],[1,'EHCI0','0x01c1a000'],[2,'OHCI0','0x01c1a400']]){
  const y=231+i*72;box(x0+20,y,198,62,label,addr,final&&i>0?C.grey:C.pale,final&&i>0?C.line:C.blue);
  if(final&&i>0){tx(x0+228,y+37,'disabled',{size:15,weight:700,color:C.muted});}
  else line([[x0+218,y+31],[x0+350,y+31],[x0+350,334],[x0+367,334]],C.blue,true);
 }
 box(x0+367,298,121,72,'PHY 0','OTG',final?C.tealP:C.amberP);
 box(x0+20,471,198,62,'EHCI1 / OHCI1','host controllers',C.pale);box(x0+367,471,121,62,'PHY 1','host',C.pale);line([[x0+218,502],[x0+367,502]]);
 tx(x0+20,574,final?'UDC: configured, high-speed':'UDC: not attached, UNKNOWN',{size:17,weight:700,color:final?C.teal:C.amber});
}
tx(36,632,'Causal isolation requires testing the two variables independently. Same init script in both builds.',{size:15,color:C.muted});
save('05-usb-phy-ownership.svg',656,'USB physical ownership changes, menu12 vs menu13');
// 6. Resource utilization.
begin('06','Firmware capacity | measured binary sizes','Each bar uses its own assigned read capacity; the DTB is the tightest window.');
for(const [i,label,actual,cap] of [[0,'SPL + U-Boot menu10',549424,589824],[1,'zImage menu13',1189984,1347584],[2,'DTB menu13',30371,30720]]){
 const y=153+i*109;tx(40,y+20,label,{weight:700,size:19});tx(1080,y+20,actual.toLocaleString('en-US')+' / '+cap.toLocaleString('en-US')+' bytes',{anchor:'end',mono:true,size:16});rect(40,y+32,1040,32,C.grey,C.line,4);let pct=actual/cap;rect(40,y+32,1040*pct,32,i===2?C.amber:C.blue,'none',4,0);tx(52,y+55,(pct*100).toFixed(2)+'%',{weight:700,color:C.white});tx(1080,y+87,(cap-actual).toLocaleString('en-US')+' B remaining',{anchor:'end',weight:700,size:16,color:i===2?C.amber:C.muted});
}
tx(40,511,'Measured sizes and assigned windows; spare capacity in another window cannot be used implicitly.',{size:15,color:C.muted});
save('06-capacity.svg',535,'Measured component utilization');
