const chapters = [
  ['Notice','What deserves attention?', 'Catch the change that matters among 64 busy sessions.', '#257358','#a2d9ba'],
  ['Understand','What actually happened?', 'Follow a claim back to a worker, event or artifact.', '#265bb4','#adcaff'],
  ['Decide','Where do I need judgment?', 'Choose what to approve, challenge, batch or leave alone.', '#9e502c','#ffc393'],
  ['Direct','What can I delegate?', 'Set a goal, assign limited authority and find the bottleneck.', '#76559e','#cfb3ff'],
  ['Motion','Does movement earn its time?', 'Six timed comparisons of moving and persistent cues.', '#9e395c','#ffa8cb'],
  ['Learn','Can the interface teach itself?', 'Find a control, use it, then see whether the cue can disappear.', '#006d79','#87d7da'],
  ['Operate','What could one person run?', 'Steer product, support and delivery with a limited review budget.', '#805d11','#f8d574']
]
const kinds={D:'Durable pattern',A:'Adaptation',B:'Open bet'}
const sources={
  strips:['Mackay · Paper flight strips','Controllers used position, writing and shared visibility to coordinate. Applying this to software agents is a hypothesis.','https://www.lri.fr/~mackay/pdffiles/TOCHI2000.SaferPaper.pdf'],
  aware:['Endsley · Situation awareness','Separate perceiving a change, understanding its significance and projecting its consequences.','https://journals.sagepub.com/doi/abs/10.1518/001872095779049543'],
  cockpit:['Hutchins · Distributed cognition','An arrangement of instruments can preserve working knowledge across tasks and people.','https://www.sciencedirect.com/science/article/pii/0364021395900209'],
  automation:['Bainbridge · Ironies of automation','Automation can leave the person with the difficult work of monitoring and recovering from failures.','https://www.sciencedirect.com/science/article/pii/0005109883900468'],
  alert:['Prometheus · Alertmanager','A working precedent for grouping alerts and inhibiting duplicates. Grouping rules need a review path.','https://prometheus.io/docs/alerting/latest/alertmanager/'],
  breaks:['Iqbal & Bailey · Notification timing','Their study compared immediate delivery with delivery at task boundaries. Time-critical requests need a separate policy.','https://experts.illinois.edu/en/publications/effects-of-intelligent-notification-management-on-users-and-their/'],
  return:['Trafton et al. · Resuming interrupted work','Preparing to resume before an interruption can help a person return to a suspended goal.','https://www.sciencedirect.com/science/article/pii/S1071581903000235'],
  initiative:['Horvitz · Mixed initiative','Assess the cost of error and uncertainty about intent before choosing whether to act or ask.','https://www.microsoft.com/en-us/research/wp-content/uploads/2016/11/chi99horvitz.pdf'],
  human:['Amershi et al. · Human–AI interaction','Set expectations, make correction efficient and let people steer the system over time.','https://www.microsoft.com/en-us/research/publication/guidelines-for-human-ai-interaction/'],
  trust:['Buçinca et al. · Overreliance','Interventions that encouraged independent thought reduced overreliance in their experiment, with a preference cost.','https://arxiv.org/abs/2102.09692'],
  direct:['Shneiderman · Direct manipulation','Visible objects and reversible, incremental actions make effects easier to inspect.','https://www.cl.cam.ac.uk/~pr10/iui/shneiderman83.pdf'],
  flow:['The Kanban Guide · Flow measures','Distinguish work in progress, throughput, age and cycle time. All rates here are illustrative.','https://kanbanguides.org/the-kanban-guide/2025.5/pdf/kanban-guide.v2025.5.en.pdf'],
  transition:['Heer & Robertson · Animated transitions','Controlled chart tasks found benefits for some transitions. Agent tracking requires its own test.','https://idl.uw.edu/papers/animated-transitions'],
  trends:['Robertson et al. · Trend visualization','Animated trends can be engaging while static alternatives support more accurate analysis.','https://pubmed.ncbi.nlm.nih.gov/18988980/'],
  maps:['Bederson & Boltman · Spatial maps','Viewpoint transitions were evaluated in a fixed information space. Moving targets are a different problem.','https://ieeexplore.ieee.org/document/801854'],
  limits:['Tversky et al. · Animation and comprehension','Compare equivalent information, and ask whether the movement itself can be apprehended.','https://www.tc.columbia.edu/faculty/bt2158/faculty-profile/files/_Morrison_Betrancourt_AnimationCanitfacilitate.pdf'],
  cues:['Norman · Signifiers','A visible cue tells someone which action is available and where to take it.','https://jnd.org/signifiers-not-affordances/'],
  marks:['Kurtenbach & Buxton · Marking menus','The visible menu and the expert gesture can share a path. Expert speed alone says little about discovery.','https://billbuxton.com/MMUserLearn.html'],
  shortcuts:['Grossman et al. · Hotkey learning','Menu design can affect how quickly users learn shortcuts. Check later unprompted use.','https://www.dgp.toronto.edu/public_user/ravin/papers/chi2007_learninghotkeys.pdf'],
  team:['Dell’Acqua et al. · The Cybernetic Teammate','A field experiment on product innovation found that individuals with AI could match teams without it on that task.','https://www.nber.org/papers/w33641'],
  meta:['Vaccaro et al. · Human–AI combinations','Results varied by task and comparison baseline. Combining a human and AI does not guarantee better decisions.','https://www.nature.com/articles/s41562-024-02024-1'],
  agents:['ParallelPilot · Parallel coding sessions','A recent design probe studied planning and monitoring across coding sessions in short tasks. Its findings are preliminary.','https://arxiv.org/abs/2609.33113']
}
const studies=[]
function study(meta,make) {studies.push({...meta,chapter:Math.floor((meta.id-1)/6),make})}
