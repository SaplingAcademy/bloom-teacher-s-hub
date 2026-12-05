import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  CalendarDays,
  Gamepad2,
  KeyRound,
  ListChecks,
  Lock,
  Map as MapIcon,
  Sprout,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { teacherPortalApi } from "@/lib/student-portal/api";
import { usePortalText } from "../use-student-portal";
import { TeacherAccessTab } from "./TeacherAccessTab";
import { TeacherActivitiesTab } from "./TeacherActivitiesTab";
import { TeacherGamesTab } from "./TeacherGamesTab";
import { TeacherPlansTab } from "./TeacherPlansTab";
import { TeacherProgressTab } from "./TeacherProgressTab";
import { TeacherLessonsTab } from "./TeacherLessonsTab";
import { TeacherLibraryTab } from "./TeacherLibraryTab";
import { teacherKeys, useTeacherId } from "./shared";

/** Portal do aluno dentro do Teacher's Hub. Disponibilidade e permissões são decididas no banco. */
export function TeacherStudentPortal() {
  const { t } = usePortalText();
  const tid = useTeacherId();
  const available = useQuery({
    queryKey: [...teacherKeys.all(tid), "available"],
    queryFn: teacherPortalApi.available,
    enabled: Boolean(tid),
  });

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <header>
        <h1 className="font-outfit text-2xl font-extrabold tracking-tight text-foreground sm:text-3xl">
          {t("studentPortal.teacher.title")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("studentPortal.teacher.subtitle")}</p>
      </header>
      {available.isPending ? (
        <Skeleton className="h-40 w-full rounded-2xl" />
      ) : !available.data ? (
        <div className="flex items-start gap-3 rounded-2xl border bg-muted/30 p-5 text-sm">
          <Lock className="mt-0.5 h-5 w-5 text-muted-foreground" aria-hidden />
          <p>{t("studentPortal.teacher.unavailable")}</p>
        </div>
      ) : (
        <>
          <p className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-sm">
            {t("studentPortal.teacher.pilot")}
          </p>
          <Tabs defaultValue="access">
            <TabsList className="h-auto flex-wrap">
              <TabsTrigger value="access">
                <KeyRound className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentPortal.teacher.tabs.access")}
              </TabsTrigger>
              <TabsTrigger value="plans">
                <MapIcon className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentEco.teacher.tabs.plans")}
              </TabsTrigger>
              <TabsTrigger value="lessons">
                <CalendarDays className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentPortal.teacher.tabs.lessons")}
              </TabsTrigger>
              <TabsTrigger value="activities">
                <ListChecks className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentPortal.teacher.tabs.activities")}
              </TabsTrigger>
              <TabsTrigger value="games">
                <Gamepad2 className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentEco.teacher.tabs.games")}
              </TabsTrigger>
              <TabsTrigger value="library">
                <BookOpen className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentPortal.teacher.tabs.library")}
              </TabsTrigger>
              <TabsTrigger value="progress">
                <Sprout className="mr-1.5 h-4 w-4" aria-hidden />
                {t("studentEco.teacher.tabs.progress")}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="access" className="pt-4">
              <TeacherAccessTab />
            </TabsContent>
            <TabsContent value="plans" className="pt-4">
              <TeacherPlansTab />
            </TabsContent>
            <TabsContent value="lessons" className="pt-4">
              <TeacherLessonsTab />
            </TabsContent>
            <TabsContent value="activities" className="pt-4">
              <TeacherActivitiesTab />
            </TabsContent>
            <TabsContent value="games" className="pt-4">
              <TeacherGamesTab />
            </TabsContent>
            <TabsContent value="library" className="pt-4">
              <TeacherLibraryTab />
            </TabsContent>
            <TabsContent value="progress" className="pt-4">
              <TeacherProgressTab />
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
