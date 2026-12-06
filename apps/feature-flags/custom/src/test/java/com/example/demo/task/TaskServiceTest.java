package com.example.demo.task;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

@ExtendWith(MockitoExtension.class)
class TaskServiceTest {

    @Mock
    private TaskRepository taskRepository;

    @InjectMocks
    private TaskService taskService;

    @Test
    void listTasksReturnsAllWhenFilterIsNull() {
        Task first = taskWithId(1L, "Write tests", "Add unit tests", TaskPriority.HIGH);
        Task second = taskWithId(2L, "Review PR", null, TaskPriority.LOW);
        when(taskRepository.findAll()).thenReturn(List.of(first, second));

        List<TaskResponse> result = taskService.listTasks(null);

        assertThat(result).hasSize(2);
        assertThat(result).extracting(TaskResponse::id).containsExactly(1L, 2L);
        verify(taskRepository).findAll();
        verify(taskRepository, never()).findByCompleted(any(Boolean.class));
    }

    @Test
    void listTasksFiltersByCompletedStatus() {
        Task completedTask = taskWithId(3L, "Ship baseline", null, TaskPriority.MEDIUM);
        completedTask.markCompleted();
        when(taskRepository.findByCompleted(true)).thenReturn(List.of(completedTask));

        List<TaskResponse> result = taskService.listTasks(true);

        assertThat(result).hasSize(1);
        assertThat(result.get(0).completed()).isTrue();
        verify(taskRepository).findByCompleted(true);
    }

    @Test
    void getTaskReturnsMappedResponseWhenFound() {
        Task task = taskWithId(10L, "Inspect logs", "Check actuator", TaskPriority.MEDIUM);
        when(taskRepository.findById(10L)).thenReturn(Optional.of(task));

        TaskResponse response = taskService.getTask(10L);

        assertThat(response.id()).isEqualTo(10L);
        assertThat(response.title()).isEqualTo("Inspect logs");
        assertThat(response.priority()).isEqualTo(TaskPriority.MEDIUM);
    }

    @Test
    void getTaskThrowsWhenNotFound() {
        when(taskRepository.findById(99L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> taskService.getTask(99L))
                .isInstanceOf(TaskNotFoundException.class)
                .hasMessageContaining("99");
    }

    @Test
    void createTaskTrimsTitleAndNormalizesBlankDescription() {
        when(taskRepository.save(any(Task.class))).thenAnswer(invocation -> {
            Task saved = invocation.getArgument(0);
            ReflectionTestUtils.setField(saved, "id", 5L);
            return saved;
        });

        CreateTaskRequest request = new CreateTaskRequest("  Configure profiles  ", "   ", TaskPriority.HIGH);
        TaskResponse response = taskService.createTask(request);

        assertThat(response.id()).isEqualTo(5L);
        assertThat(response.title()).isEqualTo("Configure profiles");
        assertThat(response.description()).isNull();
        assertThat(response.priority()).isEqualTo(TaskPriority.HIGH);
        assertThat(response.completed()).isFalse();
        assertThat(response.createdAt()).isNotNull();
    }

    @Test
    void completeTaskMarksTaskCompleted() {
        Task task = taskWithId(7L, "Complete task", null, TaskPriority.LOW);
        when(taskRepository.findById(7L)).thenReturn(Optional.of(task));

        TaskResponse response = taskService.completeTask(7L);

        assertThat(response.completed()).isTrue();
    }

    @Test
    void deleteTaskDeletesExistingTask() {
        Task task = taskWithId(8L, "Delete me", null, TaskPriority.LOW);
        when(taskRepository.findById(8L)).thenReturn(Optional.of(task));

        taskService.deleteTask(8L);

        verify(taskRepository).delete(task);
    }

    @Test
    void deleteTaskThrowsWhenMissing() {
        when(taskRepository.findById(404L)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> taskService.deleteTask(404L))
                .isInstanceOf(TaskNotFoundException.class);
        verify(taskRepository, never()).delete(any(Task.class));
    }

    @Test
    void listTasksSortedByPriorityOrdersHighMediumLowThenIdAsc() {
        Task low1 = taskWithId(1L, "Low", null, TaskPriority.LOW);
        Task high4 = taskWithId(4L, "High 4", null, TaskPriority.HIGH);
        Task medium2 = taskWithId(2L, "Medium", null, TaskPriority.MEDIUM);
        Task high3 = taskWithId(3L, "High 3", null, TaskPriority.HIGH);
        when(taskRepository.findAll()).thenReturn(List.of(low1, high4, medium2, high3));

        List<TaskResponse> result = taskService.listTasksSortedByPriority(null);

        assertThat(result).extracting(TaskResponse::id).containsExactly(3L, 4L, 2L, 1L);
    }

    @Test
    void getSummaryReturnsAggregatedCounts() {
        when(taskRepository.count()).thenReturn(5L);
        when(taskRepository.countByCompleted(true)).thenReturn(2L);

        TaskSummaryResponse summary = taskService.getSummary();

        assertThat(summary).isEqualTo(new TaskSummaryResponse(5L, 2L, 3L));
    }

    @Test
    void bulkCompleteMarksAllPendingTasksCompleted() {
        Task pending1 = taskWithId(1L, "Pending 1", null, TaskPriority.HIGH);
        Task pending2 = taskWithId(2L, "Pending 2", null, TaskPriority.LOW);
        when(taskRepository.findByCompleted(false)).thenReturn(List.of(pending1, pending2));
        when(taskRepository.count()).thenReturn(3L);
        when(taskRepository.countByCompleted(true)).thenReturn(3L);

        BulkCompleteResponse response = taskService.bulkComplete();

        assertThat(pending1.isCompleted()).isTrue();
        assertThat(pending2.isCompleted()).isTrue();
        verify(taskRepository).flush();
        assertThat(response).isEqualTo(new BulkCompleteResponse(2, 3L, 3L, 0L));
    }

    private static Task taskWithId(Long id, String title, String description, TaskPriority priority) {
        Task task = new Task(title, description, priority);
        ReflectionTestUtils.setField(task, "id", id);
        return task;
    }
}
