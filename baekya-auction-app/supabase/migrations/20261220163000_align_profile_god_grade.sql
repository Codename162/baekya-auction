-- Keep the profile grade constraint aligned with the supported GOD grade.
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_grade_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_grade_check
  CHECK (grade IS NULL OR grade = ANY (ARRAY['GOD','S','A','B','C','D']::text[]));
