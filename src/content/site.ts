// Everything the site says lives in this file. Change it here and rebuild.

export const person = {
  name: 'Abin Mohammed Nizam',
  shortName: 'Abin Nizam',
  role: 'AI engineer',
  location: 'Thiruvananthapuram, Kerala, India',
  city: 'Thiruvananthapuram',
  timeZone: 'Asia/Kolkata',
  email: 'abinmohd007@gmail.com',
  linkedin: 'https://linkedin.com/in/abin-nizam/',
  github: 'https://github.com/coldieAb',
  cv: 'cv/Abin-Mohammed-Nizam-CV.pdf',
  /** Shown next to the green dot. Set to '' to hide it. */
  status: 'Open to conversations',
};

/**
 * Optional extras. Each one appears on the site only when it is filled in,
 * because the CV has nothing to put here yet and made-up praise helps nobody.
 */
export const extras = {
  /** Real quotes only: { quote, name, role } */
  testimonials: [] as { quote: string; name: string; role: string }[],
  /** { name, year, url } */
  awards: [] as { name: string; year: string; url?: string }[],
  /** A Cal.com or Calendly address. When set, it replaces the built-in time picker. */
  bookingUrl: '',
  /** A Figma prototype embed address, shown in the screening case study. */
  figmaUrl: '',
};

export type RegionId = 'start' | 'why' | 'screening' | 'law' | 'landslides' | 'restoration' | 'toolkit' | 'path' | 'contact';

/** The order of the guided tour. `stain` colours the frame, the mini-map and the dust around it. */
export const regions: { id: RegionId; name: string; stain: 'ink' | 'teal' | 'violet' | 'orange' | 'pink' }[] = [
  { id: 'start', name: 'Start', stain: 'ink' },
  { id: 'path', name: 'Experience', stain: 'ink' },
  { id: 'toolkit', name: 'Toolkit', stain: 'ink' },
  { id: 'screening', name: 'Screening', stain: 'teal' },
  { id: 'law', name: 'Law Genie', stain: 'violet' },
  { id: 'landslides', name: 'Landslides', stain: 'orange' },
  { id: 'restoration', name: 'Restoration', stain: 'pink' },
  { id: 'why', name: 'Why me', stain: 'ink' },
  { id: 'contact', name: 'Contact', stain: 'ink' },
];

/** The links at the top, in page order. Each one opens its first section and stays marked through all of them. */
export const menu: { name: string; to: RegionId; holds: RegionId[] }[] = [
  { name: 'About', to: 'start', holds: ['start'] },
  { name: 'Experience', to: 'path', holds: ['path', 'toolkit'] },
  { name: 'Projects', to: 'screening', holds: ['screening', 'law', 'landslides', 'restoration'] },
  { name: 'Contact', to: 'contact', holds: ['contact'] },
];

export const hero = {
  headline: ['I build AI that', 'looks closely.'],
  intro:
    'I’m Abin Mohammed Nizam, an AI engineer in Thiruvananthapuram. I research hard problems, learn whatever they need, and take the result all the way to a phone that works without internet.',
};

export interface Quality {
  stain: 'pink' | 'orange' | 'teal' | 'violet';
  title: string;
  text: string;
  /** Where the proof is: a section, and for a case study its id, so it can open in the drawer. */
  proof: { label: string; region: RegionId; study?: string };
}

export const why = {
  title: 'Why put me on your team?',
  intro: 'Four things I bring besides the code. Turn the dial to see each one, and the work behind it.',
  qualities: [
    {
      stain: 'pink',
      title: 'I research before I build',
      text: 'I want to know why something works, not just that it does. To grade lesions, I compared two families of models across three datasets, then tested them on data they had never seen, so the score could be trusted.',
      proof: { label: 'See the study', region: 'screening', study: 'grading' },
    },
    {
      stain: 'orange',
      title: 'I learn what the job needs',
      text: 'I joined Manalife AI as an intern and was an AI engineer seven months later. The work needed models, an Android app, a cloud backend and security, so I took on all four.',
      proof: { label: 'See my path', region: 'path' },
    },
    {
      stain: 'teal',
      title: 'I build with the people who use it',
      text: 'I talk with doctors, clinicians, health workers and ASHA workers to see the work the way they do. I review each build with them, so they shape it along the way instead of meeting it at the end.',
      proof: { label: 'See the workflow', region: 'screening', study: 'offline' },
    },
    {
      stain: 'violet',
      title: 'I see it through',
      text: 'I built a cancer screening platform from scratch and own it end to end: architecture, models, backend and releases. Its models now run 7 to 10 times faster on low-cost phones than where they started.',
      proof: { label: 'See the platform', region: 'screening' },
    },
  ] as Quality[],
  closing: 'I’m looking for a team where I can keep researching, keep learning, and help the people around me do the same.',
};

export const screening = {
  title: 'Cervical cancer screening that works without internet',
  meta: 'Manalife AI, July 2025 to now. Joined as an intern, now AI engineer.',
  problem:
    'Low-connectivity clinics can’t wait for a cloud model to answer, and the phones they have are not fast.',
  solution:
    'I built the platform from scratch: web app, Android app and cloud backend. Detection, segmentation and classification run on the phone itself. Work is saved offline and syncs later.',
  impact:
    'The models run 7 to 10 times faster on low-cost hardware, and a screening can start and finish with no signal.',
  tags: ['Android', 'ONNX', 'Vision transformers', 'Cloud backend', 'LLM reports', 'Role-based access'],
  localisation: { precision: 0.967, recall: 0.982, map50: 0.98 },
  lesion: { map50: 0.9 },
  grading: { auc: 0.78 },
  speedup: [7, 10] as const,
};

export interface Study {
  id: string;
  title: string;
  result: string;
  problem: string;
  approach: string;
  outcome: string;
  tags: string[];
  /** Used by the filter above the tiles. */
  kinds: StudyKind[];
}
export type StudyKind = 'Models' | 'App' | 'Safety';

export const studies: Study[] = [
  {
    id: 'on-device',
    title: 'Running the models on a cheap phone',
    result: '7–10× faster',
    problem: 'Clinic phones are slow, and a cloud model is no help without a signal.',
    approach:
      'I put the detection, segmentation and classification models on the Android phone itself, then optimised inference for low-cost hardware.',
    outcome: 'Inference runs 7 to 10 times faster than where it started.',
    tags: ['On-device inference', 'Android', 'Optimisation'],
    kinds: ['Models', 'App'],
  },
  {
    id: 'grading',
    title: 'Grading lesions without fooling myself',
    result: 'ROC-AUC 0.78',
    problem:
      'It is easy to get a flattering score in medical imaging. If the same patient lands in both training and test data, the model looks better than it is.',
    approach:
      'I compared CNN and self-supervised vision-transformer backbones, frozen and fine-tuned, across three datasets. Every split was by patient, and models were tested on datasets they had not seen.',
    outcome: 'ROC-AUC 0.78, measured in a way that guards against leakage and dataset bias.',
    tags: ['Vision transformers', 'Self-supervised learning', 'Cross-dataset validation'],
    kinds: ['Models', 'Safety'],
  },
  {
    id: 'offline',
    title: 'A workflow that never waits for the network',
    result: 'Works offline',
    problem: 'An app that needs the network stops working exactly where screening is needed.',
    approach: 'I designed the whole screening workflow to run without internet and sync later.',
    outcome: 'Low-connectivity clinics can use it from the first step to the last.',
    tags: ['Offline-first', 'Sync', 'Workflow design'],
    kinds: ['App'],
  },
  {
    id: 'reports',
    title: 'Reports drafted by a language model',
    result: 'Privacy first',
    problem: 'Every screening needs a written report, and patient data has to stay protected while it is made.',
    approach:
      'I integrated LLMs to write clinical reports automatically and to answer questions in an in-app assistant, with safeguards around patient data.',
    outcome: 'Reports and help live inside the same app as the screening.',
    tags: ['LLM APIs', 'Clinical reports', 'Data privacy'],
    kinds: ['App', 'Safety'],
  },
  {
    id: 'platform',
    title: 'One platform, many organisations',
    result: 'Audited access',
    problem: 'Several organisations share the platform, and people should only see what their role allows.',
    approach:
      'I built role-based access across organisations, admin analytics and regulation-aligned audit logging, and led a security remediation based on OWASP.',
    outcome: 'Access follows role and organisation, and actions are logged for audit.',
    tags: ['Role-based access', 'OWASP', 'Audit logging'],
    kinds: ['Safety', 'App'],
  },
  {
    id: 'detectors',
    title: 'Finding anatomy and lesions',
    result: 'mAP@50 0.98',
    problem: 'Before anything can be graded, the model has to find the right place in the image, and the image has to be good enough.',
    approach:
      'As an intern I benchmarked CNN and transformer detectors, built a quality gate for captured images, exported models to ONNX with output-parity checks, and built the first prototype of the platform.',
    outcome:
      'The best localisation model reached 96.7% precision and 98.2% recall (mAP@50 0.98). The lesion model reached mAP@50 0.90.',
    tags: ['Detection', 'Segmentation', 'ONNX', 'Quality gate'],
    kinds: ['Models'],
  },
];

export const law = {
  title: 'Law Genie answers legal questions and shows its source',
  meta: '2025. LangChain, Gemini, RAG.',
  body: 'A retrieval-augmented legal assistant. It finds the passage in a curated legal corpus first, then answers from that passage, so every answer can be checked.',
  questions: [
    'Can I be arrested without being told why?',
    'Is school free for children?',
    'Can the state treat me differently because of my religion?',
    'Can the government take my property?',
    'Who can I ask to protect my rights?',
    'What is the best pizza in Kollam?',
  ],
};

export const landslides = {
  title: 'Spotting landslide risk from radar',
  meta: '2025. M.Tech thesis. CNN, SAR remote sensing.',
  body: 'Wet soil slides. My thesis trained a CNN to estimate soil moisture from ALOS PALSAR satellite radar, to flag the slopes at risk.',
};

export const restoration = {
  title: 'Making a blurred image readable again',
  meta: '2024. Deep learning, attention.',
  body: 'A residual-attention network with gated fusion that sharpens an image and raises its resolution in one pass.',
};

export type Group = 'Languages' | 'AI and ML' | 'Web, mobile and cloud';

export interface Skill {
  name: string;
  short?: string;
  group: Group;
  what: string;
  proof?: string;
  at?: ('screening' | 'law' | 'site')[];
}

export const skills: Skill[] = [
  { name: 'Python', group: 'Languages', what: 'Model training and backends', proof: 'The two networks running on this page were trained with it.', at: ['site'] },
  { name: 'TypeScript', group: 'Languages', what: 'Typed web and app code', proof: 'This site is written in it.', at: ['site'] },
  { name: 'JavaScript', group: 'Languages', what: 'The language of the browser', proof: 'The networks on this page run in it, with no ML library.', at: ['site'] },
  { name: 'SQL', group: 'Languages', what: 'Querying data' },
  { name: 'Java', group: 'Languages', what: 'Object-oriented and Android code' },
  { name: 'C', group: 'Languages', what: 'Close to the hardware' },
  { name: 'PyTorch', group: 'AI and ML', what: 'Training neural networks', proof: 'Trained the two networks on this page.', at: ['site'] },
  { name: 'TensorFlow', short: 'Tensor­Flow', group: 'AI and ML', what: 'Training and shipping models' },
  { name: 'scikit-learn', group: 'AI and ML', what: 'Classical machine learning' },
  { name: 'YOLO', group: 'AI and ML', what: 'Fast CNN object detection' },
  { name: 'DETR', group: 'AI and ML', what: 'Transformer object detection' },
  { name: 'Vision Transformers', short: 'Vision trans­formers', group: 'AI and ML', what: 'Image understanding with attention', proof: 'Benchmarked self-supervised backbones, frozen and fine-tuned, for lesion grading.', at: ['screening'] },
  { name: 'OpenCV', group: 'AI and ML', what: 'Image processing' },
  { name: 'ONNX Runtime', group: 'AI and ML', what: 'Running models anywhere', proof: 'Exported the screening models and checked their outputs still matched.', at: ['screening'] },
  { name: 'Hugging Face', group: 'AI and ML', what: 'Open models and datasets' },
  { name: 'LangChain', group: 'AI and ML', what: 'Chaining language models with data', proof: 'The backbone of Law Genie.', at: ['law'] },
  { name: 'RAG', group: 'AI and ML', what: 'Answers grounded in documents', proof: 'How Law Genie keeps every answer tied to a source.', at: ['law'] },
  { name: 'LLM APIs', group: 'AI and ML', what: 'Language models as a service', proof: 'Report drafting and an assistant in the screening app, and Gemini in Law Genie.', at: ['screening', 'law'] },
  { name: 'React', group: 'Web, mobile and cloud', what: 'Web interfaces' },
  { name: 'React Native', group: 'Web, mobile and cloud', what: 'Android and iOS apps' },
  { name: 'FastAPI', group: 'Web, mobile and cloud', what: 'Python APIs' },
  { name: 'Node.js', group: 'Web, mobile and cloud', what: 'JavaScript on the server', proof: 'Builds and tests this site.', at: ['site'] },
  { name: 'Firebase', group: 'Web, mobile and cloud', what: 'App backend and sync' },
  { name: 'Google Cloud', group: 'Web, mobile and cloud', what: 'Cloud services' },
  { name: 'AWS', group: 'Web, mobile and cloud', what: 'Cloud services' },
  { name: 'Docker', group: 'Web, mobile and cloud', what: 'Same environment everywhere' },
  { name: 'Git', group: 'Web, mobile and cloud', what: 'Version control' },
  { name: 'GitHub Actions', group: 'Web, mobile and cloud', what: 'Automated builds and releases' },
];

export interface Milestone {
  id: string;
  from: string; // YYYY-MM
  to: string | null; // null = now
  title: string;
  place: string;
  detail: string;
  kind: 'study' | 'work' | 'project';
}

export const milestones: Milestone[] = [
  {
    id: 'btech',
    from: '2019-06',
    to: '2023-05',
    title: 'B.Tech in Computer Science and Engineering',
    place: 'TKM College of Engineering, Kollam',
    detail: 'CGPA 7.02 out of 10.',
    kind: 'study',
  },
  {
    id: 'mtech',
    from: '2023-09',
    to: '2025-05',
    title: 'M.Tech in Computer Science (AI/ML)',
    place: 'Digital University Kerala, Thiruvananthapuram',
    detail: 'CGPA 7.0 out of 10. Thesis on soil moisture and landslide prediction from satellite radar.',
    kind: 'study',
  },
  {
    id: 'intern',
    from: '2025-07',
    to: '2026-02',
    title: 'AI Engineer Intern',
    place: 'Manalife AI Pvt. Ltd., Thiruvananthapuram',
    detail: 'Trained and benchmarked medical-imaging models, built the image-quality gate and the first platform prototype.',
    kind: 'work',
  },
  {
    id: 'engineer',
    from: '2026-02',
    to: null,
    title: 'AI Engineer',
    place: 'Manalife AI Pvt. Ltd., Thiruvananthapuram',
    detail: 'Own the screening platform end to end: architecture, models, backend and releases.',
    kind: 'work',
  },
];

export const pathProjects = [
  { year: 2024, name: 'Restoration', region: 'restoration' as RegionId },
  { year: 2025, name: 'Law Genie', region: 'law' as RegionId },
  { year: 2025, name: 'Landslides', region: 'landslides' as RegionId },
];

export const contact = {
  title: 'Got something that needs a closer look?',
};

export const seo = {
  title: 'Abin Mohammed Nizam, AI engineer: computer vision and medical imaging',
  description:
    'Interactive portfolio of Abin Mohammed Nizam, an AI engineer and full-stack developer in Kerala, India. On-device computer vision, medical imaging, retrieval and image restoration, with live demos that run in your browser.',
  keywords: [
    'Abin Mohammed Nizam',
    'Abin Nizam',
    'AI engineer portfolio',
    'computer vision engineer',
    'medical imaging AI',
    'on-device AI',
    'machine learning engineer Kerala',
    'AI engineer Thiruvananthapuram',
    'interactive portfolio',
    'digital portfolio',
    'creative portfolio',
    'online portfolio website',
    'personal brand website',
    'work archive',
    'creative developer portfolio',
    'full-stack developer portfolio',
    'frontend engineer portfolio',
    'WebGL interactive portfolio',
    'creative developer Kochi',
    'AI engineer Bengaluru',
    'remote AI engineer India',
    'remote full-stack developer India',
    'hire AI engineer',
    'hire creative developer',
  ],
};
