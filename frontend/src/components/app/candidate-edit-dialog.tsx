import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useUpdateCandidate, useDeleteCandidate } from "@/hooks/use-api";
import type { Candidate, CandidatePatch, InterviewStatus } from "@/lib/api/types";

const opt = (max: number) => z.string().trim().max(max);
const schema = z.object({
  name: opt(120),
  phone: opt(30).refine((v) => !v || /^[+\d][\d\s\-()]{6,}$/.test(v), "Enter a valid phone number"),
  college: opt(160),
  degree: opt(80),
  graduationYear: z.string().trim().refine((v) => !v || (/^\d{4}$/.test(v) && +v >= 1960 && +v <= 2035), "Year must be 1960–2035"),
  appliedRole: opt(80),
  interviewStatus: z.enum(["not_scheduled", "scheduled", "completed", "no_show"]),
});
type Form = z.infer<typeof schema>;

const toForm = (c: Candidate): Form => ({
  name: c.name ?? "", phone: c.phone ?? "", college: c.college ?? "", degree: c.degree ?? "",
  graduationYear: c.graduationYear?.toString() ?? "", appliedRole: c.appliedRole ?? "", interviewStatus: c.interviewStatus,
});

export function CandidateEditDialog({ candidate, onClose }: { candidate: Candidate | null; onClose: () => void }) {
  const updateMut = useUpdateCandidate();
  const deleteMut = useDeleteCandidate();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const form = useForm<Form>({ resolver: zodResolver(schema) });
  useEffect(() => { if (candidate) form.reset(toForm(candidate)); }, [candidate]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = form.handleSubmit((v) => {
    if (!candidate) return;
    const n = (s: string) => (s ? s : null);
    const patch: CandidatePatch = {
      name: n(v.name), phone: n(v.phone), college: n(v.college), degree: n(v.degree),
      graduationYear: v.graduationYear ? +v.graduationYear : null, appliedRole: n(v.appliedRole),
      interviewStatus: v.interviewStatus as InterviewStatus,
    };
    updateMut.mutate({ id: candidate.id, patch }, { onSuccess: onClose });
  });

  const handleDelete = () => {
    if (!candidate) return;
    deleteMut.mutate(candidate.id, {
      onSuccess: () => {
        setShowDeleteConfirm(false);
        onClose();
      }
    });
  };

  const fields: [keyof Form, string][] = [["name", "Full name"], ["phone", "Phone"], ["college", "College"], ["degree", "Degree"], ["graduationYear", "Graduation year"], ["appliedRole", "Applied role"]];
  return (
    <Dialog open={!!candidate} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit {candidate?.id}</DialogTitle>
          <DialogDescription>Email and skills come from the source email and CV and can't be edited here. Leave a field blank if unknown.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2" noValidate>
          {fields.map(([k, label]) => (
            <div key={k} className="space-y-1.5">
              <Label htmlFor={k}>{label}</Label>
              <Input id={k} {...form.register(k)} aria-invalid={!!form.formState.errors[k]} />
              {form.formState.errors[k] && <p className="text-xs text-destructive">{form.formState.errors[k]?.message}</p>}
            </div>
          ))}
          <div className="space-y-1.5">
            <Label>Interview status</Label>
            <Select value={form.watch("interviewStatus")} onValueChange={(v) => form.setValue("interviewStatus", v as Form["interviewStatus"])}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="not_scheduled">Not scheduled</SelectItem>
                <SelectItem value="scheduled">Scheduled</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="no_show">No show</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="destructive" onClick={() => setShowDeleteConfirm(true)} className="mr-auto">
              <Trash2 className="mr-1 size-4" /> Delete
            </Button>
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={updateMut.isPending}>{updateMut.isPending ? "Saving…" : "Save changes"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>

      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete candidate?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete <strong>{candidate?.name || candidate?.email || candidate?.id}</strong> and all associated application records. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction 
              onClick={handleDelete} 
              disabled={deleteMut.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMut.isPending ? "Deleting…" : "Delete candidate"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}
