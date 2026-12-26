// Compact schematics use the same visual vocabulary as the full experiments.
function cover(d){
 const c='var(--accent)',ink='var(--text)',sub='var(--muted)',bg='var(--panel)',hot='var(--hot)',gold='var(--warn)',sky='var(--info)'
 const wash='color-mix(in srgb,var(--accent) 22%,var(--panel))',line='var(--line)'
 const rect=(x,y,w,h,f=wash,r=5,edge='none')=>box(x,y,w,h,f,r,`stroke="${edge}" stroke-width="1.2"`)
 const rects=(n,fn)=>join(times(n,fn)),dot=(x,y,r=5,color=c)=>point(x,y,r,color)
 const wire=(d,k=c,w=1.75,attr='')=>path(d,k,w,attr)
 const segment=(x,y,w,color=c,h=5)=>rect(x,y,w,h,color,h/2)
 const text=(x,y,s,color=ink,size=11)=>txt(x,y,s,color,size,'font-weight="590" text-anchor="middle"')
 const tick=(x,y,color=c)=>wire(`M${x-4} ${y}l3 3 6-7`,color,2)
 const arrow=(x,y,color=ink)=>wire(`M${x-7} ${y-6}l7 6-7 6`,color)
 const paper=(x,y,w,h,f=bg)=>rect(x,y,w,h,f,5,line)
 const node=(x,y,on=false)=>dot(x,y,15,on?c:wash)+dot(x,y,5,on?bg:c)
 const clock=(x,y,r)=>point(x,y,r,wash,'stroke="'+c+'" stroke-width="2"')+wire(`M${x} ${y-r*.64}V${y}l${.47*r} ${r*.24}`,c,3)
 const track=(x,y,w=143)=>segment(x,y,w,line)
 const tile=(x,y,name,on=false)=>rect(x,y,62,31,on?c:bg,6,on?c:line)+text(x+31,y+20,name,on?bg:ink,12)
 let out=''
 switch(d.id){
 case 1:out=rects(4,i=>{const x=i===1?55:43,y=15+26*i;return paper(x,y,183,22)+text(x+23,y+15,['A13','C08','P31','G24'][i],i===1?c:sub,10)+segment(x+49,y+9,[65,48,79,56][i],i===1?c:line)+rect(x+155,y+2,26,18,i===1?gold:wash,3)+(i===1?text(x+168,y+14,'+',bg,13):'')});break
 case 2:out=rects(60,i=>{const x=49+i%10*19,y=19+Math.floor(i/10)*18,on=[17,42].includes(i);return rect(x,y,15,14,on?gold:i%5===1?c:wash,3)+(on?text(x+7.5,y+11,'?',bg,11):'')});break
 case 3:out=paper(49,9,192,112)+text(145,32,'Noon edition',ink,16)+wire('M62 41h166',ink,1)+rects(3,i=>segment(63,55+i*21,44,sub)+segment(119,55+i*21,31,line)+wire('M158 '+(57+i*21)+'h17',sub,1)+segment(183,55+i*21,38,[c,hot,sub][i]));break
 case 4:out=rects(17,i=>segment(34+13*i,22,8,sky,5+i*3%8))+wire('M35 92H68V79H98V61H244',c,3)+wire('M35 106H74V95H109V77H151V65H185V51H244',sub,1.4,'stroke-dasharray="3 4"')+dot(244,61);break
 case 5:out=rects(12,i=>{const x=37+19*i,z=[70,151,225][Math.floor(i/4)];return dot(x,24,3,i===3?hot:c)+wire(`M${x} 28 C${x} 67 ${z} 65 ${z} 97`,i===3?hot:c,1.3)})+rects(3,i=>dot([70,151,225][i],99,10,ink)+text([70,151,225][i],103,'4',bg));break
 case 6:out=rects(12,i=>{const y=14+i*9,z=i<8?41:i<11?80:107,k=i<8?sky:i<11?gold:hot;return dot(57,y,3,k)+wire(`M60 ${y} C123 ${y} 140 ${z} 213 ${z}`,k,1.7)+rect(204,z-6,30,12,k,3)});break
 case 7:out=wire('M53 31V65H93V98',sub,1.5)+rects(3,i=>segment([44,44,85][i],24+i*33,[83,129,153][i],i===2?sky:c,14)+dot([126,172,238][i],31+i*33,8,i===2?sky:c))+wire('M136 11V118',gold,2,'stroke-dasharray="5 3"');break
 case 8:out=clock(46,65,22)+clock(244,65,22)+rects(4,i=>{const y=20+i*30,z=[20,80,110,50][i],k=[sub,c,hot,gold][i];return dot(84,y,3,k)+dot(206,z,3,k)+wire(`M84 ${y} C121 ${y} 158 ${z} 206 ${z}`,k)});break
 case 9:out=paper(51,13,127,101)+rects(5,i=>segment(65,31+i*16,[73,88,59,76,50][i],i===2?gold:line))+rect(147,43,95,66,ink,5)+text(194,65,'23 / 24',bg,15)+rects(2,i=>segment(162,80+10*i,50+i*13,sub,3))+wire('M127 65h19',gold);break
 case 10:out=wire('M40 62H83V30H168V62H243M83 62V98H212V62',sub,2)+rects(6,i=>rect([30,71,70,141,121,207][i],[55,23,91,23,91,55][i],[41,70,51,37,26,45][i],14,[2,4].includes(i)?sub:c,4))+wire('M251 13V117',gold,1.7,'stroke-dasharray="3 3"');break
 case 11:out=rects(4,i=>point(111,65,58-i*13,'none',`stroke="${c}" opacity="${.26+i*.18}"`))+dot(111,65,10,c)+wire('M120 65H177L195 32H227M177 65L195 98H227',c,1.6)+dot(227,32,8,c)+dot(227,98,8,hot);break
 case 12:out=rects(5,i=>tile(34+75*(i%3),16+39*Math.floor(i/3),['210','610','340','230','115'][i],[0,2,3].includes(i)))+rects(3,i=>segment([35,92,182][i],102,[54,87,61][i],[c,sky,gold][i],9));break
 case 13:out=clock(67,65,36)+rects(3,i=>track(122,38+i*26,123)+segment(122+i*22,35+i*26,[40,51,66][i],i===2?hot:c,11)+wire('M'+[174,218,222][i]+' '+(29+i*26)+'v23',gold,2));break
 case 14:out=rect(36,19,133,94,bg,6,line)+rects(4,i=>segment(53,34+i*18,[63,62,79,71][i],i<2?c:line)+(i<2?tick(146,37+i*18):dot(146,37+i*18,3,sub)))+point(214,53,18,'none','stroke="'+c+'" stroke-width="7"')+wire('M214 71V106M217 94H228M217 105H226',c,7);break
 case 15:out=rects(3,i=>rect(36+i*74,24,65,82,i===1?c:bg,6,line)+text(68+i*74,52,'ABC'[i],i===1?bg:sub)+text(68+i*74,82,['20%','5%','2%'][i],i===1?bg:ink,18));break
 case 16:out=rects(8,i=>{const x=38+i%4*56,y=21+Math.floor(i/4)*49,r=[4,6].includes(i);return rect(x,y,46,40,r?wash:bg,5,r?gold:line)+segment(x+9,y+9,27,r?gold:line,3)+(r?text(x+23,y+32,'!',gold,16):tick(x+23,y+26))});break
 case 17:out=rect(42,13,56,104,bg,10,sub)+rect(50,24,40,72,wash)+text(70,64,'r7',ink,14)+rect(139,30,120,72,bg,5,sub)+rect(148,38,102,55,wash)+text(199,71,'r8',ink,16)+segment(130,101,138,sub,5)+wire('M99 53h30',hot)+arrow(129,53,hot)+wire('M129 76H99l6-6',c);break
 case 18:out=paper(50,11,191,108)+segment(66,25,75,sub,7)+segment(66,45,132,line)+text(103,73,'30 days',c,14)+text(182,73,'14 days',hot,14)+wire('M150 68h65',hot)+segment(66,90,153,line)+segment(66,102,91,line,4);break
 case 19:out=paper(37,23,89,84)+rects(3,i=>segment(50,40+i*21,41,line)+tick(110,42+i*21)+wire('M129 64L178 '+(31+i*34),c,1.3)+rect(177,21+i*34,68,21,i===2?c:wash));break
 case 20:out=rects(3,i=>paper(33+i*78,24,67,91)+segment(44+i*78,36,45,line)+rect(43+i*78,79,47,23,wash))+`<g transform="rotate(-8 157 56)">${rect(105,19,89,31,c)}${text(149,39,'iOS patch',bg,12)}</g>`+wire('M130 56L71 70',c,2,'stroke-dasharray="4 4"');break
 case 21:out=rects(20,i=>{const x=70+i%5*31,y=18+Math.floor(i/5)*25;return rect(x,y,26,20,[6,7].includes(i)?hot:i%3===0?c:wash,4)+([6,7].includes(i)?text(x+13,y+14,'×',bg,13):'')});break
 case 22:out=rect(32,16,224,99,bg,5,line)+rect(34,18,108,62,wash,4,c)+rects(6,i=>dot([56,91,123,229,56,195][i],34+Math.floor(i/2)*30,8,i<3?c:hot)+text([56,91,123,229,56,195][i],38+Math.floor(i/2)*30,i<3?'✓':'?',bg));break
 case 23:out=rects(24,i=>{const h=4+Math.floor(i/4)*12+(i%4)*5;return rect(36+i*9,112-h,8,h,gold,1)+rect(36+i*9,93-h,8,18,sky,1)})+wire('M36 113H77V102H137V91H185V80H250',c,3);break
 case 24:out=rects(72,i=>rect(41+i%18*12,25+Math.floor(i/18)*20,9,15,i<8?hot:wash,2))+wire('M41 109h92',hot,3);break
 case 25:out=rects(5,i=>{const y=15+i*22,v=15+[1,2,4,0,3][i]*22;return segment(42,y,57,i===3?c:sub,10)+segment(191,v,57,i===3?c:sub,10)+wire(`M100 ${y+5}C136 ${y+5} 155 ${v+5} 190 ${v+5}`,i===3?c:line,i===3?3:1.4)});break
 case 26:out=rect(47,35,72,60,wash)+text(83,68,'Pay',ink,13)+wire('M119 65H154L177 34H204M154 65L177 96H204',c)+tile(182,18,'App')+tile(182,81,'Tests',true);break
 case 27:out=rect(41,14,97,62,bg,5,line)+text(89,49,'$ K13',c,15)+rects(5,i=>rect(43+43*i,94,36,23,i===3?c:wash,4))+wire('M139 43C187 43 185 65 189 90',c,2,'stroke-dasharray="4 4"');break
 case 28:out=rects(15,i=>{const x=48+i%5*40,y=22+Math.floor(i/5)*35;return rect(x,y,33,27,wash)+text(x+16,y+18,i===8?'◆':'≋',i===8?ink:sub,11)})+rect(164,53,41,35,'none',7,'#c8f16f')+rect(159,48,51,45,'none',10,'#c8f16f');break
 case 29:out=rects(20,i=>{const h=i===11?91:16+(i*13%36);return rect(36+i*11,113-h,8,h,i===11?hot:c,2)})+wire('M28 43H262',hot,1.7,'stroke-dasharray="4 4"');break
 case 30:out=rects(5,i=>track(45,22+i*21,156)+segment(45,20+i*21,[111,79,48,123,60][i],i===2?c:sub,9)+text(229,28+i*21,['+4','−9','+17','+1','−5'][i],i===2?c:ink,13));break
 case 31:out=rect(39,16,212,98,bg,6,line)+rect(44,21,120,44,wash)+rect(44,68,120,41,wash,4,c)+rect(167,21,79,88,wash)+rect(78,72,55,13,c,3)+wire('M116 25V55L110 49M116 55L122 49',ink,2);break
 case 32:out=point(145,65,43,'none','stroke="'+sub+'" stroke-dasharray="4 4"')+node(145,65,true)+rects(4,i=>node([145,201,145,89][i],[17,65,113,65][i]))+wire('M165 65H182',c,3)+arrow(182,65,c);break
 case 33:out=rects(3,i=>rect(49+68*i,36,55,54,i===1?c:bg,9,i===1?c:line)+text(76+68*i,71,'OPD'[i],i===1?bg:ink,20)+text(76+68*i,108,['Open','Pin','Defer'][i],sub,11));break
 case 34:out=paper(52,13,186,103)+rects(4,i=>segment(67,38+i*17,[92,124,82,64][i],i===1?c:line))+`<path fill="${c}" d="M192 12h27v50l-13-12-14 12Z"/>`;break
 case 35:out=wire('M54 48H225M55 48V93H136',sub)+node(55,48,true)+node(136,48)+node(136,93)+node(225,48)+wire('M228 77C215 116 169 113 172 83l5 9M172 83l-7 7',gold,2);break
 case 36:out=rects(4,i=>rect(43+i%2*105,18+Math.floor(i/2)*52,98,43,i===0?c:wash)+text(92+i%2*105,44+Math.floor(i/2)*52,i===0?'File':'Review',i===0?bg:sub,13));break
 case 37:out=rects(5,i=>{const a=1.257*i-1.571,x=145+85*Math.cos(a),y=68+49*Math.sin(a);return wire(`M145 68L${x} ${y}`,sub)+rect(x-20,y-11,40,22,wash,6,c)})+node(145,68,true);break
 case 38:out=rects(52,i=>{const j=i%29;return dot((i<29?92:184)+Math.cos(j*2.4)*Math.sqrt(j)*7,(i<29?54:73)+Math.sin(j*2.4)*Math.sqrt(j)*7,3,i<29?c:sky)})+dot(241,29,5,hot)+point(241,29,12,'none','stroke="'+hot+'"');break
 case 39:out=rects(4,i=>segment(54,24+23*i,[134,191,119,151][i],wash,12)+segment(54,24+23*i,[94,35,90,72][i],colors[i],12));break
 case 40:out=clock(145,65,48)+rects(8,i=>dot(145+48*Math.cos(i*Math.PI/4),65+48*Math.sin(i*Math.PI/4),i===3?7:4,i===3?hot:c));break
 case 41:out=rects(2,i=>paper(53+101*i,17,85,96)+text(95+101*i,41,i?'B':'A',sub,12)+text(95+101*i,67,i?'+9%':'+18%',ink,19)+text(95+101*i,92,i?'1.8%':'6.2%',i?c:hot,14));break
 case 42:out=rects(12,i=>rect(40+i%6*36,31+Math.floor(i/6)*38,30,31,i===8?gold:i<8?c:wash)+text(55+i%6*36,51+Math.floor(i/6)*38,pad(i+1),i<=8?bg:ink,11));break
 }
 return svg(290,130,out)
}
