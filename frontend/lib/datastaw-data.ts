export type Employee = { code: string; name: string; email: string; pod: string; role: string; status: 'Active' | 'On leave' | 'Inactive'; initials: string; color: string }
export type Brand = { name: string; code: string; region: string; coverage: number; status: string }
export type Process = { name: string; code: string; brand: string; staffing: string; status: string }

export const employees: Employee[] = [
  {code:'DS-2041',name:'Ava Thompson',email:'ava.thompson@datastraw.co',pod:'Northstar',role:'Pod lead',status:'Active',initials:'AT',color:'sand'},
  {code:'DS-2042',name:'Noah Williams',email:'noah.williams@datastraw.co',pod:'Northstar',role:'CX specialist',status:'Active',initials:'NW',color:'sage'},
  {code:'DS-2043',name:'Mia Chen',email:'mia.chen@datastraw.co',pod:'Daybreak',role:'CX specialist',status:'On leave',initials:'MC',color:'rose'},
  {code:'DS-2044',name:'Liam Patel',email:'liam.patel@datastraw.co',pod:'Daybreak',role:'Pod lead',status:'Active',initials:'LP',color:'blue'},
  {code:'DS-2045',name:'Isabella Garcia',email:'isabella.garcia@datastraw.co',pod:'Evergreen',role:'CX specialist',status:'Active',initials:'IG',color:'lilac'},
  {code:'DS-2046',name:'Ethan Brooks',email:'ethan.brooks@datastraw.co',pod:'Evergreen',role:'CX specialist',status:'Active',initials:'EB',color:'peach'},
  {code:'DS-2047',name:'Sophia Kim',email:'sophia.kim@datastraw.co',pod:'Northstar',role:'CX specialist',status:'Active',initials:'SK',color:'mint'},
  {code:'DS-2048',name:'Oliver James',email:'oliver.james@datastraw.co',pod:'Daybreak',role:'CX specialist',status:'Active',initials:'OJ',color:'gold'},
  {code:'DS-2049',name:'Amelia Wilson',email:'amelia.wilson@datastraw.co',pod:'Evergreen',role:'CX specialist',status:'Active',initials:'AW',color:'sand'},
  {code:'DS-2050',name:'Lucas Martin',email:'lucas.martin@datastraw.co',pod:'Northstar',role:'CX specialist',status:'Active',initials:'LM',color:'sage'},
  ...Array.from({length:20}, (_,i) => { const names = ['Harper Lewis','James Anderson','Evelyn Hall','Benjamin Young','Luna Scott','Henry Adams','Ella Baker','Alexander Green','Grace Nelson','Daniel Hill','Chloe Carter','Jack Mitchell','Zoe Perez','Owen Roberts','Aria Turner','Leo Phillips','Nora Campbell','Samuel Parker','Layla Evans','Wyatt Edwards']; const name=names[i]; const pods=['Northstar','Daybreak','Evergreen']; return {code:`DS-${2051+i}`,name,email:`${name.toLowerCase().replace(' ','.')}@datastraw.co`,pod:pods[i%3],role:i%7===0?'Pod lead':'CX specialist',status:'Active' as const,initials:name.split(' ').map(v=>v[0]).join(''),color:['sand','sage','rose','blue','lilac','peach','mint','gold'][i%8]} })
]
export const brands: Brand[] = [
  {name:'Aster & Oak',code:'AST',region:'North America',coverage:98,status:'Active'}, {name:'Goodfolk',code:'GDF',region:'North America',coverage:94,status:'Active'}, {name:'Morrow Supply',code:'MOR',region:'Europe',coverage:91,status:'Active'}, {name:'Field Notes Co.',code:'FNC',region:'North America',coverage:88,status:'Active'}, {name:'Juniper Home',code:'JUN',region:'APAC',coverage:96,status:'Active'}, {name:'Sunday Market',code:'SUN',region:'Europe',coverage:82,status:'Review'}
]
export const processes: Process[] = [
  {name:'Customer care',code:'CARE',brand:'Aster & Oak',staffing:'3 / day',status:'Active'}, {name:'Order management',code:'ORD',brand:'Aster & Oak',staffing:'2 / day',status:'Active'}, {name:'Customer care',code:'CARE',brand:'Goodfolk',staffing:'2 / day',status:'Active'}, {name:'Returns & refunds',code:'RET',brand:'Goodfolk',staffing:'2 / day',status:'Active'}, {name:'Customer care',code:'CARE',brand:'Morrow Supply',staffing:'2 / day',status:'Active'}, {name:'Social support',code:'SOC',brand:'Field Notes Co.',staffing:'1 / day',status:'Active'}, {name:'Order management',code:'ORD',brand:'Juniper Home',staffing:'2 / day',status:'Active'}, {name:'Customer care',code:'CARE',brand:'Sunday Market',staffing:'2 / day',status:'Review'}
]
export const coverageTrend = [{day:'Mon',coverage:96,target:95},{day:'Tue',coverage:93,target:95},{day:'Wed',coverage:98,target:95},{day:'Thu',coverage:94,target:95},{day:'Fri',coverage:97,target:95},{day:'Sat',coverage:89,target:92},{day:'Sun',coverage:92,target:92}]
export const brandCoverage = brands.slice(0,5).map(({name,coverage})=>({name:name.split(' ')[0],coverage}))
export const activity = [
  {title:'Roster draft generated',detail:'June 2025 · Company-wide',time:'10 min ago',icon:'calendar'},
  {title:'Leave request approved',detail:'Mia Chen · Jun 18–20',time:'42 min ago',icon:'check'},
  {title:'Employee import completed',detail:'12 records · 0 errors',time:'2 hours ago',icon:'upload'},
  {title:'Coverage rule updated',detail:'Goodfolk · Customer care',time:'Yesterday',icon:'settings'}
]
export const conflicts = [
  {id:'CF-2406',title:'Insufficient eligible employees',brand:'Sunday Market',process:'Customer care',date:'Jun 12, 2025',severity:'Blocking',required:2,eligible:1,scheduled:1,detail:'Only one eligible employee is available for a two-person minimum. A cross-brand assignment may resolve the gap.'},
  {id:'CF-2405',title:'Schedule-caused coverage gap',brand:'Aster & Oak',process:'Order management',date:'Jun 14, 2025',severity:'Blocking',required:2,eligible:4,scheduled:1,detail:'One scheduled employee is marked weekly off. The eligible pool has enough capacity to cover the shift.'},
  {id:'CF-2404',title:'Temporary unavailability',brand:'Morrow Supply',process:'Customer care',date:'Jun 18, 2025',severity:'Warning',required:2,eligible:3,scheduled:1,detail:'An approved leave overlaps with the current draft assignment.'},
  {id:'CF-2403',title:'Allocation conflict',brand:'Goodfolk',process:'Returns & refunds',date:'Jun 21, 2025',severity:'Warning',required:2,eligible:3,scheduled:2,detail:'One employee is allocated to two processes in the same shift window.'}
]
export const pods = ['Northstar','Daybreak','Evergreen']
export const navGroups = [
 {label:'Workspace',items:[['Dashboard','/'],['Roster','/roster'],['Conflicts','/conflicts']]},
 {label:'People & work',items:[['Employees','/employees'],['Brands','/brands'],['Processes','/processes'],['Assignments','/assignments']]},
 {label:'Planning',items:[['Rules & Calendar','/rules'],['Availability & Leaves','/availability'],['Holidays','/holidays'],['Reports','/reports']]},
 {label:'Company',items:[['Initial setup','/setup'],['Import history','/imports'],['Settings','/settings']]}
]
